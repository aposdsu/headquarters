import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { escapeHtml, link, sendEmails } from "./send.ts";

// The two emails that carry a link to a system admin: one to a new address,
// to prove it works before it's the one they sign in with, and one to set a
// new password after Forgot password. Neither is a setup link.

export const SYSTEM_ADMIN_LINK_KIND = "system-admin-link-email";

/** How long a link to a new email address works. */
export const EMAIL_LINK_HOURS = 24;

/** How long a link to set a new password works. */
export const PASSWORD_LINK_MINUTES = 60;

const Payload = z.object({
  linkId: z.uuid(),
  what: z.enum(["email", "password"]),
  to: z.string().min(1),
  firstName: z.string().nullable(),
  url: z.url(),
});
type Payload = z.infer<typeof Payload>;

const jobKey = (linkId: string) => `${SYSTEM_ADMIN_LINK_KIND}:${linkId}`;

/** Queues it in the caller's transaction. */
export async function queueSystemAdminLinkEmail(
  tx: Database,
  email: Omit<Payload, "linkId">,
) {
  const linkId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: jobKey(linkId),
    kind: SYSTEM_ADMIN_LINK_KIND,
    payload: { ...email, linkId },
  });
}

/** The subject and lines of each, in the app's name. */
export function systemAdminLinkEmail(
  { what, firstName }: Pick<Payload, "what" | "firstName">,
  app: string,
): { subject: string; lines: string[]; label: string } {
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  // Placeholder copy, for the Designer Agent to word.
  if (what === "email") {
    return {
      subject: `Confirm your new email for ${app}`,
      label: "Use this email",
      lines: [
        greeting,
        `Open this link to make this the email you sign in with as a system admin of ${app}:`,
        `It works for ${EMAIL_LINK_HOURS} hours. If you didn't ask for it, ignore this email: nothing changes.`,
      ],
    };
  }
  return {
    subject: `Set a new password for ${app}`,
    label: "Set a new password",
    lines: [
      greeting,
      `Someone asked to reset your system admin password for ${app}. Set a new one here:`,
      `It works for 1 hour. The link sets a new password only: you still enter a code from your authenticator app to sign in. If you didn't ask, ignore this email: your password stays the same.`,
    ],
  };
}

export function sendSystemAdminLinkEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const parsed = Payload.parse(payload);
    const app = appName(await getChapterSettings(db));
    const { subject, lines, label } = systemAdminLinkEmail(parsed, app);
    const [greeting, what, after] = lines;
    await send({
      db,
      jobKey: jobKey(parsed.linkId),
      emails: [
        {
          kind: SYSTEM_ADMIN_LINK_KIND,
          to: { address: parsed.to },
          subject,
          text: `${greeting}\n\n${what}\n${parsed.url}\n\n${after}\n`,
          html: [
            `<p>${escapeHtml(greeting)}</p>`,
            `<p>${escapeHtml(what)}</p>`,
            `<p>${link(parsed.url, label)}</p>`,
            `<p>${escapeHtml(after)}</p>`,
          ].join("\n"),
          footer: `This email is about your ${app} system admin login, so it always comes.`,
        },
      ],
    });
  };
}
