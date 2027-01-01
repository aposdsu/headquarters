import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";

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
  if (what === "email") {
    return {
      subject: `Confirm the new email for your ${app} system admin login`,
      label: "Confirm email",
      lines: [
        greeting,
        `You asked to make this the email you sign in to ${app} with as a system admin. Confirm it here:`,
        `It works for ${EMAIL_LINK_HOURS} hours, and only once. Until it's opened, nothing changes. If you weren't expecting this email, you can ignore it.`,
      ],
    };
  }
  return {
    subject: `Set a new password for your ${app} system admin login`,
    label: "Set a new password",
    lines: [
      greeting,
      `Someone asked to reset the password for your ${app} system admin login. Set a new one here:`,
      `It works for ${PASSWORD_LINK_MINUTES / 60} hour, and only once. It sets your password only: signing in still needs a code from your authenticator app. If you didn't ask, ignore this email: your password stays the same.`,
    ],
  };
}

export function sendSystemAdminLinkEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const parsed = Payload.parse(payload);
    const app = appName(await getChapterSettings(db));
    await send({
      db,
      jobKey: jobKey(parsed.linkId),
      emails: [systemAdminLinkMessage(parsed, app)],
    });
  };
}

/** The whole email to a system admin with one of the two links. */
export function systemAdminLinkMessage(
  parsed: Pick<Payload, "what" | "firstName" | "to" | "url">,
  app: string,
): Email {
  const { subject, lines, label } = systemAdminLinkEmail(parsed, app);
  const [greeting, what, after] = lines;
  return {
    kind: SYSTEM_ADMIN_LINK_KIND,
    to: { address: parsed.to },
    subject,
    text: `${greeting}\n\n${what}\n${parsed.url}\n\n${after}\n`,
    html: [
      `<p>${escapeHtml(greeting)}</p>`,
      `<p>${escapeHtml(what)}</p>`,
    ].join("\n"),
    after: `<p>${escapeHtml(after)}</p>`,
    action: { label, url: parsed.url },
    footer: `This email is about your ${app} system admin login, so it always comes.`,
  };
}
