import { eq } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { accounts, outbox } from "../db/schema.ts";
import type { Handler } from "../jobs/outbox.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";
import { isTooLate } from "./too-late.ts";

// The email with a two-step sign-in code, queued by Better Auth's sendOTP
// (server/auth.ts) when a member asks for one.

export const TWO_STEP_CODE_KIND = "two-step-code-email";

export const twoStepCodeKey = (requestId: string) =>
  `${TWO_STEP_CODE_KIND}:${requestId}`;

/** How long an emailed code works. */
export const CODE_MINUTES = 10;

const Payload = z.object({
  requestId: z.uuid(),
  accountId: z.string().min(1),
  // Where it went, as the outbox shows it while it waits.
  to: z.string().optional(),
  // The code itself. Gone from the outbox once it's sent.
  code: z.string().optional(),
});

export function twoStepCodeEmail(input: {
  app: string;
  address: string;
  code: string;
}): Email {
  const { app, address, code } = input;
  const intro = "Your code is";
  const after = `It works for ${CODE_MINUTES} minutes. If you didn't try to sign in, change your password: someone else knows it.`;
  return {
    kind: TWO_STEP_CODE_KIND,
    to: { address },
    subject: `Your ${app} sign-in code`,
    text: `${intro}\n\n${code}\n\n${after}\n`,
    html: [
      `<p>${escapeHtml(intro)}</p>`,
      `<p style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:24px;letter-spacing:4px">${escapeHtml(code)}</p>`,
      `<p>${escapeHtml(after)}</p>`,
    ].join("\n"),
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}

export function sendTwoStepCodeEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const { requestId, accountId, to, code } = Payload.parse(payload);
    if (!code) return;
    const key = twoStepCodeKey(requestId);
    const [account] = await db
      .select({ address: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    if (account && !(await isTooLate(db, key, CODE_MINUTES))) {
      const app = appName(await getChapterSettings(db));
      await send({
        db,
        jobKey: key,
        emails: [twoStepCodeEmail({ app, code, address: account.address })],
      });
    }
    // The code stays only, hashed, in Better Auth's verification table.
    await db
      .update(outbox)
      .set({ payload: { requestId, accountId, to } })
      .where(eq(outbox.key, key));
  };
}
