import { eq } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { accounts, members, outbox } from "../db/schema.ts";
import type { Handler } from "../jobs/outbox.ts";
import { escapeHtml, link, sendEmails, type Email } from "./send.ts";
import { isTooLate } from "./too-late.ts";

// The email with a link to set a new password, queued by Better Auth's
// sendResetPassword (server/auth.ts).

export const RESET_EMAIL_KIND = "password-reset-email";

export const resetEmailKey = (requestId: string) =>
  `${RESET_EMAIL_KIND}:${requestId}`;

/** How long the link works. */
export const RESET_LINK_MINUTES = 60;

/** The last line of an email to a member with the link "Reset your password". */
export const NO_LINK_EMAIL =
  "If the email with the link doesn't come, talk to an officer.";

const Payload = z.object({
  requestId: z.uuid(),
  accountId: z.string().min(1),
  // Better Auth's link, holding the one-time token. Gone once it's sent.
  url: z.url().optional(),
});

/** The reset email for one account. */
export function resetEmail(input: {
  app: string;
  firstName: string | null;
  address: string;
  url: string;
}): Email {
  const { app, firstName, address, url } = input;
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const ask = `Someone asked to reset the password you use for ${app}. Set a new one here:`;
  const after =
    "It works for 1 hour. If you didn't ask, ignore this email: your password stays the same.";
  return {
    kind: RESET_EMAIL_KIND,
    to: { address },
    subject: `Set a new password for ${app}`,
    text: `${greeting}\n\n${ask}\n${url}\n\n${after}\n`,
    html: [greeting, ask, link(url, "Set a new password"), after]
      .map((p, i) => `<p>${i === 2 ? p : escapeHtml(p)}</p>`)
      .join("\n"),
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}

export function sendPasswordResetEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const { requestId, accountId, url } = Payload.parse(payload);
    if (!url) return;
    const key = resetEmailKey(requestId);
    const [account] = await db
      .select({ address: accounts.email, firstName: members.firstName })
      .from(accounts)
      .leftJoin(members, eq(members.accountId, accounts.id))
      .where(eq(accounts.id, accountId));
    if (account && !(await isTooLate(db, key, RESET_LINK_MINUTES))) {
      const app = appName(await getChapterSettings(db));
      await send({
        db,
        jobKey: key,
        emails: [resetEmail({ app, url, ...account })],
      });
    }
    await forgetLink(db, key, { requestId, accountId });
  };
}

/** The token stays only in Better Auth's verification table once sent. */
async function forgetLink(
  db: Database,
  key: string,
  payload: { requestId: string; accountId: string },
) {
  await db.update(outbox).set({ payload }).where(eq(outbox.key, key));
}
