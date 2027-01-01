import { notInArray } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { systemAdmins } from "../db/schema.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { maskEmail } from "../../lib/sign-in.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";

// The emails telling a system admin what happened to their own sign-in: reset
// or removed by another system admin, a new authenticator app, new backup
// codes, or a new password. Each says when, and who when it was someone else.
// None carries a setup link: only the system admin who made one sends it. The
// last three go to every other system admin, so one stolen login can't quietly
// let someone else in; with no system admin named, it was the recovery command.

export const SYSTEM_ADMIN_SIGN_IN_KIND = "system-admin-sign-in-email";

export const SIGN_IN_NEWS = [
  "reset",
  "removed",
  "two-step",
  "backup-codes",
  "password",
  "email-change",
  "added-other",
  "reset-other",
  "removed-other",
] as const;
export type SignInNews = (typeof SIGN_IN_NEWS)[number];

const Payload = z.object({
  newsId: z.uuid(),
  news: z.enum(SIGN_IN_NEWS),
  /** Their first name then, or null before they gave one. */
  firstName: z.string().nullable(),
  /** The system admin who did it, by name (their email before they gave one). */
  by: z.string().nullable(),
  /**
   * Who or what it's about when that isn't the one reading: the address a
   * change was asked for, or the system admin another one added, reset or
   * removed, by name (their email before they gave one).
   */
  about: z.string().nullable().default(null),
  at: z.iso.datetime(),
  // Read now, not when it's sent: a removed system admin's row is gone by then.
  to: z.string(),
});
type Payload = z.infer<typeof Payload>;

const jobKey = (newsId: string) => `${SYSTEM_ADMIN_SIGN_IN_KIND}:${newsId}`;

/** Queues it in the caller's transaction. */
export async function queueSystemAdminSignInEmail(
  tx: Database,
  news: Omit<Payload, "newsId" | "at" | "about"> & { about?: string },
) {
  const newsId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: jobKey(newsId),
    kind: SYSTEM_ADMIN_SIGN_IN_KIND,
    payload: { about: null, ...news, newsId, at: now().toISOString() },
  });
}

/**
 * Tells every system admin but those named that another was added, reset or
 * removed. `by` is the one who did it, or null for the recovery command.
 */
export async function tellOtherSystemAdmins(
  tx: Database,
  event: {
    news: "added-other" | "reset-other" | "removed-other";
    about: string;
    by: string | null;
    /** Who doesn't get it: whoever did it and whoever it happened to. */
    except: string[];
  },
) {
  const others = await tx
    .select({ email: systemAdmins.email, firstName: systemAdmins.firstName })
    .from(systemAdmins)
    .where(
      event.except.length > 0
        ? notInArray(systemAdmins.id, event.except)
        : undefined,
    );
  for (const other of others) {
    await queueSystemAdminSignInEmail(tx, {
      news: event.news,
      firstName: other.firstName,
      by: event.by,
      about: event.about,
      to: other.email,
    });
  }
}

const OTHERS = new Set<string>(["added-other", "reset-other", "removed-other"]);

const ASK_FOR_RESET =
  "If that wasn't you, ask another system admin to reset your sign-in now.";

/** The subject and lines of each, in the app's name and time. */
export function systemAdminSignInEmail(
  {
    news,
    by,
    firstName,
    about,
  }: Pick<Payload, "news" | "by" | "firstName" | "about">,
  app: string,
  when: string,
): { subject: string; lines: string[] } {
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const actor = by
    ? `${by}, a system admin,`
    : "Someone with access to the app's servers";
  const them = about ?? "a system admin";
  const ifUnexpected = `If you didn't expect this, ${by ? `talk to ${by}, or remove` : "remove"} them on the System admins page.`;
  switch (news) {
    case "reset":
      return {
        subject: `Your ${app} system admin sign-in was reset`,
        lines: [
          greeting,
          `${actor} reset your password and two-step sign-in on ${when}. You're signed out everywhere. ${by ? `They'll send you a link to set your sign-in up again. If you didn't expect this, talk to ${by}.` : "A system admin will send you a link to set your sign-in up again."}`,
        ],
      };
    case "removed":
      return {
        subject: `You're no longer a system admin of ${app}`,
        lines: [
          greeting,
          `${actor} removed you as a system admin on ${when}. You're signed out, and your system admin login no longer works. Anything you changed stays, with your name on it.`,
        ],
      };
    case "two-step":
      return {
        subject: `Two-step sign-in was set up again for your ${app} system admin login`,
        lines: [
          greeting,
          `Two-step sign-in was set up again with a new authenticator app on ${when}. Your old app and backup codes stopped working. ${ASK_FOR_RESET}`,
        ],
      };
    case "backup-codes":
      return {
        subject: `New backup codes for your ${app} system admin login`,
        lines: [
          greeting,
          `New backup codes were made on ${when}. Your old codes stopped working. ${ASK_FOR_RESET}`,
        ],
      };
    case "password":
      return {
        subject: `Your ${app} password was changed`,
        lines: [
          greeting,
          `Your password was changed on ${when}. If that wasn't you, choose a new one with Forgot password on the system admin sign-in page, and ask another system admin to reset your two-step sign-in.`,
        ],
      };
    case "email-change":
      return {
        subject: `Your ${app} system admin email is changing`,
        lines: [
          greeting,
          `A link was sent to ${about ? maskEmail(about) : "a new address"} on ${when} to make it the email you sign in with. Until it's opened, you still sign in with this address.`,
          "If that wasn't you, ask another system admin to reset your sign-in now, which stops the link working. If it's already been opened, they can remove you and add you again with this address.",
        ],
      };
    case "added-other":
      return {
        subject: `${them} was added as a system admin of ${app}`,
        lines: [
          greeting,
          `${actor} added ${them} as a system admin on ${when}. ${ifUnexpected}`,
        ],
      };
    case "reset-other":
      return {
        subject: `${them}'s system admin sign-in was reset on ${app}`,
        lines: [
          greeting,
          `${actor} reset ${them}'s sign-in on ${when}. ${ifUnexpected}`,
        ],
      };
    case "removed-other":
      return {
        subject: `${them} was removed as a system admin of ${app}`,
        lines: [
          greeting,
          `${actor} removed ${them} as a system admin on ${when}.${by ? ` If you didn't expect this, talk to ${by}.` : ""}`,
        ],
      };
  }
}

export function sendSystemAdminSignInEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const parsed = Payload.parse(payload);
    const settings = await getChapterSettings(db);
    const app = appName(settings);
    const when = formatChapterTime(
      new Date(parsed.at),
      settings.timeZone,
      "EEE, MMM d 'at' h:mm a",
    );
    await send({
      db,
      jobKey: jobKey(parsed.newsId),
      emails: [systemAdminSignInMessage(parsed, app, when)],
    });
  };
}

/** The whole email to a system admin about their own sign-in. */
export function systemAdminSignInMessage(
  parsed: Pick<Payload, "news" | "firstName" | "by" | "about" | "to">,
  app: string,
  when: string,
): Email {
  const { subject, lines } = systemAdminSignInEmail(parsed, app, when);
  return {
    kind: SYSTEM_ADMIN_SIGN_IN_KIND,
    to: { address: parsed.to },
    subject,
    text: `${lines.join("\n\n")}\n`,
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n"),
    footer: OTHERS.has(parsed.news)
      ? undefined
      : `This email is about your ${app} system admin login, so it always comes.`,
  };
}
