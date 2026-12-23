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
  GoogleDailyLimit,
  GoogleNeedsPermission,
  googleRequest,
  type GoogleDeps,
} from "../google/client.ts";
import { readRefreshToken } from "../google/tokens.ts";
import { madeProgress, stopIfOutOfTime, Waiting } from "../jobs/outbox.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import { turnFor } from "../jobs/priority.ts";
import { slotFor } from "../jobs/slots.ts";
import { appUrl, getQStash } from "../jobs/qstash.ts";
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
  /** The message's HTML, already safe; the shared layout goes around it. */
  html: string;
  /** An officer's contact email for a group email. Automatic emails reply to the chapter's contact address. */
  replyTo?: string;
  /** For kinds a member can turn off: where the one-click unsubscribe goes. */
  unsubscribe?: {
    url: string;
    /** Where the mail app posts its one click, when `url` is a page. */
    oneClickUrl?: string;
  };
  /** The footer line for emails a member can't turn off, such as a group email's "Priya Raman sent this…". */
  footer?: string;
};

/** Gmail refused for being over its daily limit; the job waits for the next day. */
export class OverDailyLimit extends Waiting {
  constructor(until: Date) {
    super(
      `Gmail's daily limit is used up; trying again after ${until.toISOString()}.`,
    );
    this.name = "OverDailyLimit";
  }
}

/** The message as Gmail gets it (RFC 822). */
export async function buildMessage(
  db: Database,
  email: Email,
): Promise<Buffer> {
  return compose(await getChapterSettings(db), email);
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
    if (before?.heldUntil && before.heldUntil > now()) {
      throw new OverDailyLimit(before.heldUntil);
    }
    connected ||=
      settings.sendingEmail !== null &&
      (await readRefreshToken(db, "sending", deps?.env)) !== null;
    if (!connected) throw new GoogleConnectionBroken("sending");
    stopIfOutOfTime();
    const message = await compose(settings, email);
    if (paced) await waitForTurn(db, email.kind, deps?.sleep);
    // Only now that it's about to be tried: HQ takes a record to mean it may
    // have reached them.
    const record = before ?? (await recordTry(db, jobKey, address, email.kind));
    // Gmail can accept an email and still answer with an error, or not at all,
    // and then trying again sends it twice. That's accepted: an email is never
    // lost this way, and nothing Gmail offers prevents it. Sending has no key
    // for a safe repeat, and Google doesn't say whether it keeps a Message-ID
    // of ours or how soon a sent email can be searched for, so looking for it
    // first could hold up a password reset for an email that never went.
    try {
      await googleRequest(
        {
          db,
          account: "sending",
          url: SEND_URL,
          method: "POST",
          body: { raw: message.toString("base64url") },
          schema: z.object({ id: z.string() }),
        },
        deps,
      );
    } catch (error) {
      // Google refused this email, or the account can't send, so it reached
      // nobody.
      if (
        !before &&
        (refusedOneEmail(error) ||
          error instanceof GoogleConnectionBroken ||
          error instanceof GoogleNeedsPermission)
      ) {
        await db.delete(emailSends).where(eq(emailSends.id, record.id));
      }
      if (!(error instanceof GoogleDailyLimit)) {
        await refusals.pass(error);
        continue;
      }
      // Gmail's limit runs over a rolling 24 hours; the next chapter day's
      // daily sweep tries again, and holds it another day if still refused.
      const until = startOfDay(
        addDays(new TZDate(now(), settings.timeZone), 1),
      );
      await db
        .update(emailSends)
        .set({ heldUntil: new Date(until.getTime()) })
        .where(eq(emailSends.id, record.id));
      throw new OverDailyLimit(until);
    }
    await db
      .update(emailSends)
      .set({ sentAt: now(), heldUntil: null })
      .where(eq(emailSends.id, record.id));
    madeProgress();
  }

  // One check reads every notice that has come, so emails share their slot's.
  const due = addMinutes(now(), BOUNCE_CHECK_AFTER_MINUTES);
  await scheduleJob(db, getQStash(), {
    key: `bounce-check:${slotFor("deadline", due).toISOString()}`,
    kind: "bounce-check",
    payload: {},
    timing: "deadline",
    due,
  });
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
): Promise<Buffer> {
  if (!settings.sendingEmail) {
    throw new Error("No sending account is set in the chapter's settings.");
  }
  const replyTo = email.replyTo ?? settings.contactEmail;
  const footer = footerFor(email);
  return new MailComposer({
    from: {
      name: settings.senderName ?? appName(settings),
      address: settings.sendingEmail,
    },
    to: { name: email.to.name ?? "", address: email.to.address },
    ...(replyTo ? { replyTo } : {}),
    subject: email.subject,
    text: footer ? `${email.text}\n\n--\n${footer.text}\n` : email.text,
    html: layout(email.html, footer?.html),
    ...(email.unsubscribe
      ? {
          // RFC 8058 one-click unsubscribe. URL parsing drops line breaks,
          // so the address can't add headers of its own.
          headers: {
            "List-Unsubscribe": `<${new URL(email.unsubscribe.oneClickUrl ?? email.unsubscribe.url).href}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }
      : {}),
    // Never let message content make HQ read a file or a URL.
    disableFileAccess: true,
    disableUrlAccess: true,
    xMailer: false,
  })
    .compile()
    .build();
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

// No logo and no background colors, so mail apps' own light and dark modes
// work.
const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif`;

function layout(body: string, footer: string | undefined): string {
  return `<!doctype html>
<html><body style="margin:0">
<div style="max-width:600px;font-family:${escapeHtml(FONT)};font-size:16px;line-height:24px;color:#1F2328">
${body}
${footer === undefined ? "" : `<p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #D1D9E0;font-size:13px;line-height:18px;color:#59636E">${footer}</p>`}
</div>
</body></html>`;
}

/** A link in an email's HTML, in the shared layout's link style. */
export function link(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="color:#0969DA;text-decoration:underline">${escapeHtml(label)}</a>`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
