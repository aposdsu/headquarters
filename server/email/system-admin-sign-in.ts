import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { escapeHtml, sendEmails } from "./send.ts";

// The emails telling a system admin what happened to their own sign-in: reset
// or removed by another system admin, a new authenticator app, new backup
// codes, or a new password. Each says when, and who when it was someone else.
// None carries a setup link: only the system admin who made one sends it.

export const SYSTEM_ADMIN_SIGN_IN_KIND = "system-admin-sign-in-email";

export const SIGN_IN_NEWS = [
  "reset",
  "removed",
  "two-step",
  "backup-codes",
  "password",
] as const;
export type SignInNews = (typeof SIGN_IN_NEWS)[number];

const Payload = z.object({
  newsId: z.uuid(),
  news: z.enum(SIGN_IN_NEWS),
  /** Their first name then, or null before they gave one. */
  firstName: z.string().nullable(),
  /** The system admin who did it, by name (their email before they gave one). */
  by: z.string().nullable(),
  at: z.iso.datetime(),
  // Read now, not when it's sent: a removed system admin's row is gone by then.
  to: z.string(),
});
type Payload = z.infer<typeof Payload>;

const jobKey = (newsId: string) => `${SYSTEM_ADMIN_SIGN_IN_KIND}:${newsId}`;

/** Queues it in the caller's transaction. */
export async function queueSystemAdminSignInEmail(
  tx: Database,
  news: Omit<Payload, "newsId" | "at">,
) {
  const newsId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: jobKey(newsId),
    kind: SYSTEM_ADMIN_SIGN_IN_KIND,
    payload: { ...news, newsId, at: now().toISOString() },
  });
}

const ASK_FOR_RESET =
  "If that wasn't you, ask another system admin to reset your sign-in now.";

/** The subject and lines of each, in the app's name and time. */
export function systemAdminSignInEmail(
  { news, by, firstName }: Pick<Payload, "news" | "by" | "firstName">,
  app: string,
  when: string,
): { subject: string; lines: string[] } {
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const someone = by ?? "Another system admin";
  switch (news) {
    case "reset":
      return {
        subject: `Your ${app} system admin sign-in was reset`,
        lines: [
          greeting,
          `${someone}, a system admin, reset your password and two-step sign-in on ${when}. You're signed out everywhere. They'll send you a link to set your sign-in up again. If you didn't expect this, talk to ${someone}.`,
        ],
      };
    case "removed":
      return {
        subject: `You're no longer a system admin of ${app}`,
        lines: [
          greeting,
          `${someone}, a system admin, removed you as a system admin on ${when}. You're signed out, and your system admin login no longer works. Anything you changed stays, with your name on it.`,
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
        // Placeholder copy: the designed line also points to Forgot password
        // on the system admin sign-in page, which isn't there yet.
        lines: [
          greeting,
          `Your password was changed on ${when}. ${ASK_FOR_RESET}`,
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
    const { subject, lines } = systemAdminSignInEmail(parsed, app, when);
    await send({
      db,
      jobKey: jobKey(parsed.newsId),
      emails: [
        {
          kind: SYSTEM_ADMIN_SIGN_IN_KIND,
          to: { address: parsed.to },
          subject,
          text: `${lines.join("\n\n")}\n`,
          html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n"),
          footer: `This email is about your ${app} system admin login, so it always comes.`,
        },
      ],
    });
  };
}
