import { TZDate } from "@date-fns/tz";
import { addDays, addMinutes, startOfDay } from "date-fns";
import { and, count, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import MailComposer from "nodemailer/lib/mail-composer";
import { z } from "zod";
import {
  appName,
  getChapterSettings,
  type ChapterSettings,
} from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { emailSends, members } from "../db/schema.ts";
import {
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  googleRequest,
  GoogleRequestFailed,
  GoogleStopped,
  mayBeDone,
  type GoogleDeps,
} from "../google/client.ts";
import { googleAddress } from "../google/accounts.ts";
import { readRefreshToken } from "../google/tokens.ts";
import { googleUrl } from "../google/urls.ts";
import { madeProgress, stopIfOutOfTime, Waiting } from "../jobs/outbox.ts";
import { turnFor } from "../jobs/priority.ts";
import { appUrl } from "../jobs/qstash.ts";
import { bookBounceCheck } from "./bounces.ts";
import { createErrorClient } from "../errors.ts";
import {
  EMAILS_PAUSED,
  emailLimit,
  holdEmails,
  isHolding,
  limitIn,
  releaseEmails,
} from "./limit.ts";
import {
  escapeHtml,
  link,
  renderHtml,
  renderText,
  type Alignment,
} from "./template.ts";
import { takesTurns, waitForTurn } from "./pace.ts";
import { refusedOneEmail, Refusals } from "./refusals.ts";

// The one way HQ sends email: built with nodemailer's message
// composer and sent through the Gmail API as HQ's sending account. Called
// from outbox handlers only (.claude/skills/side-effects/SKILL.md).

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

export type Email = {
  /** The kind of email, such as "invite" or "event-reminder". */
  kind: string;
  to: { name?: string; address: string };
  subject: string;
  text: string;
  /** The message's HTML, already safe; the shared template goes around it. */
  html: string;
  /** The heading above the body. Defaults to the subject. */
  heading?: string;
  /** The inbox's preview line. Defaults to the start of the text. */
  preheader?: string;
  /** The main action, shown as a button with its plain link under it. Leave its link out of `html`. */
  action?: { label: string; url: string };
  /** Paragraphs after the button and its plain link, already safe HTML. */
  after?: string;
  /** A muted line between the button and its plain link, already safe HTML. */
  note?: string;
  /** How the body's paragraphs are aligned; "auto" centers up to three lines and left-aligns longer text. */
  align?: Alignment;
  /** An officer's contact email for a group email. Automatic emails reply to the chapter's contact address. */
  replyTo?: string;
  /** For kinds a member can turn off: where the one-click unsubscribe goes. */
  unsubscribe?: {
    url: string;
    /** Where the mail app posts its one click, when `url` is a page. */
    oneClickUrl?: string;
  };
  /** HQ's own header, which its copy in Sent keeps: what the email was. */
  mark?: { name: `X-HQ-${string}`; value: string };
  /** The footer line for emails a member can't turn off, such as a group email's "Priya Raman sent this…". */
  footer?: string;
};

/** Gmail takes no more email for now; the job waits for its next try (limit.ts). */
export class OverDailyLimit extends Waiting {
  constructor(until: Date) {
    super(`${EMAILS_PAUSED} trying again after ${until.toISOString()}.`);
    this.name = "OverDailyLimit";
  }
}

/** The message as Gmail gets it (RFC 822). */
export async function buildMessage(
  db: Database,
  email: Email,
  env?: GoogleDeps["env"],
): Promise<Buffer> {
  return compose(await getChapterSettings(db), email, env);
}

// Gmail's failure notices arrive within minutes.
const BOUNCE_CHECK_AFTER_MINUTES = 30;

/**
 * Sends each email once per job. A record per person is written before Gmail
 * is called and marked sent after, so a retried job skips the people it
 * already reached. Failures throw, leaving the outbox row to be retried.
 * Addresses Gmail already reported as no good are skipped, except for an
 * email someone is waiting for, such as a password reset: they asked for it,
 * and one try costs nothing if the address is wrong. A
 * check for new failure notices is scheduled for 30 to 45 minutes after.
 * Each email waits its turn under Gmail's limit a minute, and when the
 * delivery runs out of time the rest go in the next one. With no sending
 * account set or connected they all wait, without a turn or a record, until
 * an admin connects it. When Gmail refuses one email, the rest still go
 * before this throws, or at the last try gives up on that one.
 */
export async function sendEmails(
  {
    db,
    jobKey,
    emails,
    lastTry,
  }: { db: Database; jobKey: string; emails: Email[]; lastTry?: boolean },
  deps?: GoogleDeps,
): Promise<void> {
  if (emails.length === 0) return;
  const settings = await getChapterSettings(db);

  const byAddress = new Map(
    emails.map((email) => [email.to.address.toLowerCase(), email]),
  );
  const bouncing = await db
    .select({ address: sql<string>`lower(${members.email})` })
    .from(members)
    .where(
      and(
        isNotNull(members.emailBouncedAt),
        inArray(sql`lower(${members.email})`, [...byAddress.keys()]),
      ),
    );
  for (const { address } of bouncing) {
    if (turnFor(byAddress.get(address)!.kind) !== "at-once") {
      byAddress.delete(address);
    }
  }
  if (byAddress.size === 0) return;
  const records = new Map(
    (
      await db
        .select()
        .from(emailSends)
        .where(
          and(
            eq(emailSends.jobKey, jobKey),
            inArray(emailSends.address, [...byAddress.keys()]),
          ),
        )
    ).map((record) => [record.address, record]),
  );

  const paced = takesTurns(deps?.env);
  let connected = false;
  const refusals = new Refusals(db, {
    kind: emails[0]!.kind,
    jobKey,
    lastTry,
  });
  for (const [address, email] of byAddress) {
    const before = records.get(address);
    if (before?.sentAt) continue;
    // While Gmail takes no email, only one that someone has just asked for gets
    // a try: it may be over, and nobody else would find out before the next.
    const limit = await emailLimit(db);
    if (
      limit &&
      isHolding(limit) &&
      (before || turnFor(email.kind) !== "at-once")
    ) {
      throw new OverDailyLimit(limit.nextTry);
    }
    connected ||= (await readRefreshToken(db, "sending", deps?.env)) !== null;
    if (!connected) throw new GoogleConnectionBroken("sending");
    stopIfOutOfTime();
    const message = await compose(settings, email, deps?.env);
    if (paced) await waitForTurn(db, email.kind, deps?.sleep);
    // Only now that it's about to be tried: HQ takes a record to mean it may
    // have reached them.
    const record = before ?? (await recordTry(db, jobKey, address, email.kind));
    // Refused before, so it had reached nobody. This try may.
    if (before?.heldUntil) {
      await db
        .update(emailSends)
        .set({ heldUntil: null })
        .where(eq(emailSends.id, before.id));
    }
    // Gmail can accept an email and still answer with an error, or not at all,
    // and then trying again sends it twice. That's accepted: an email is never
    // lost this way, and nothing Gmail offers prevents it. Sending has no key
    // for a safe repeat. The way to check that its documentation leaves open
    // is an ID of ours on each email, looked for in Sent before trying again
    // (`q=rfc822msgid:<id>`, which reading the mailbox allows). Google doesn't
    // say whether it keeps a Message-ID we set or how soon a sent email can be
    // found, so without trying both with a real account, the search could hold
    // up a password reset for an email that never went.
    // As with Gmail's limit: a refusal may be over, and nobody else would find
    // out before the next time to ask.
    const evenIfStopped = !before && turnFor(email.kind) === "at-once";
    try {
      await googleRequest(
        {
          db,
          account: "sending",
          url: googleUrl(SEND_URL, deps?.env),
          method: "POST",
          body: { raw: message.toString("base64url") },
          schema: z.object({ id: z.string() }),
          evenIfStopped,
        },
        deps,
      );
    } catch (error) {
      // Google refused this email, or the account can't send, so it reached
      // nobody. One that had its try keeps its record, or it would have another
      // with every delivery.
      // Unless it may have gone in an earlier try of the same call: then the
      // record stays as it is, for one that may have reached them.
      const reachedNobody = !mayBeDone(error);
      const isAboutAccount =
        error instanceof GoogleStopped ||
        (error instanceof GoogleRequestFailed &&
          [401, 403].includes(error.status));
      if (evenIfStopped && isAboutAccount && reachedNobody) {
        await db
          .update(emailSends)
          .set({ heldUntil: now() })
          .where(eq(emailSends.id, record.id));
      } else if (
        !before &&
        reachedNobody &&
        (refusedOneEmail(error) ||
          isAboutAccount ||
          error instanceof GoogleConnectionBroken ||
          error instanceof GoogleNeedsPermission)
      ) {
        await db.delete(emailSends).where(eq(emailSends.id, record.id));
      }
      const refused = limitIn(error);
      if (!refused) {
        await refusals.pass(error);
        continue;
      }
      const { until, isNew } = await holdEmails(db, refused);
      if (isNew) {
        // Kept once for each limit: Google doesn't document the whole answer.
        (deps?.errors ?? createErrorClient(process.env)).captureException(
          error,
          { properties: { limit: refused.kind, answer: refused.answer } },
        );
      }
      // One tried in an earlier delivery, without an answer, may have too.
      if (reachedNobody && (!before || before.heldUntil)) {
        await db
          .update(emailSends)
          .set({ heldUntil: until })
          .where(eq(emailSends.id, record.id));
      }
      throw new OverDailyLimit(until);
    }
    await db
      .update(emailSends)
      .set({ sentAt: now(), heldUntil: null })
      .where(eq(emailSends.id, record.id));
    if (limit) await releaseEmails(db);
    madeProgress();
  }

  await bookBounceCheck(db, addMinutes(now(), BOUNCE_CHECK_AFTER_MINUTES));
  await refusals.finish();
}

async function recordTry(
  db: Database,
  jobKey: string,
  address: string,
  kind: string,
) {
  const [record] = await db
    .insert(emailSends)
    .values({ jobKey, address, kind })
    .returning({ id: emailSends.id });
  return record!;
}

/** Emails sent during the chapter's day that starts at `start`. */
export async function emailsSentOn(
  db: Database,
  start: TZDate,
): Promise<number> {
  const [row] = await db
    .select({ sent: count() })
    .from(emailSends)
    .where(
      and(
        gte(emailSends.sentAt, new Date(start.getTime())),
        lt(emailSends.sentAt, new Date(addDays(start, 1).getTime())),
      ),
    );
  return row.sent;
}

/** Emails sent since the start of the chapter's day, for the System page. */
export async function emailsSentToday(db: Database): Promise<number> {
  const { timeZone } = await getChapterSettings(db);
  return emailsSentOn(db, startOfDay(new TZDate(now(), timeZone)));
}

async function compose(
  settings: ChapterSettings,
  email: Email,
  env?: GoogleDeps["env"],
): Promise<Buffer> {
  const from = googleAddress("sending", env);
  if (!from) throw new Error("The app's sending account isn't set up.");
  const replyTo = email.replyTo ?? settings.contactEmail;
  const footer = footerFor(email);
  const app = appName(settings);
  return new MailComposer({
    from: {
      name: settings.senderName ?? app,
      address: from,
    },
    to: { name: email.to.name ?? "", address: email.to.address },
    ...(replyTo ? { replyTo } : {}),
    subject: email.subject,
    text: renderText({
      app,
      chapter: settings.name,
      text: email.text,
      action: email.action,
      footerText: footer?.text,
    }),
    html: renderEmail(settings, email).html,
    headers: {
      ...(email.mark && { [email.mark.name]: email.mark.value }),
      // RFC 8058 one-click unsubscribe. URL parsing drops line breaks, so the
      // address can't add headers of its own.
      ...(email.unsubscribe && {
        "List-Unsubscribe": `<${new URL(email.unsubscribe.oneClickUrl ?? email.unsubscribe.url).href}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }),
    },
    // Never let message content make HQ read a file or a URL.
    disableFileAccess: true,
    disableUrlAccess: true,
    xMailer: false,
  })
    .compile()
    .build();
}

/**
 * The subject and the whole HTML message as a recipient gets it, template
 * included. The one place an email's HTML is made, for sending and for the
 * system admin's previews.
 */
export function renderEmail(
  settings: Pick<ChapterSettings, "name" | "appName">,
  email: Email,
): { subject: string; html: string } {
  const footer = footerFor(email);
  return {
    subject: email.subject,
    html: renderHtml({
      app: appName(settings),
      chapter: settings.name,
      subject: email.subject,
      heading: email.heading,
      preheader: email.preheader,
      body: email.html,
      text: email.text,
      align: email.align,
      action: email.action,
      note: email.note,
      after: email.after,
      footer: footer?.html,
    }),
  };
}

function footerFor(email: Email): { text: string; html: string } | null {
  if (!email.unsubscribe) {
    if (!email.footer) return null;
    return { text: email.footer, html: escapeHtml(email.footer) };
  }
  const settingsUrl = appUrl("/settings/notifications");
  const lead = "You get these emails because they're on in your settings.";
  return {
    text: `${lead} Turn off these emails: ${email.unsubscribe.url} · Notification settings: ${settingsUrl}`,
    html: `${lead} ${link(email.unsubscribe.url, "Turn off these emails")} · ${link(settingsUrl, "Notification settings")}`,
  };
}

export { escapeHtml, link };
