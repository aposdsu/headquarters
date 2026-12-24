import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { outbox, signInMethods } from "../db/schema.ts";
import type { Handler } from "../jobs/outbox.ts";
import { CALENDAR_PROVIDER, decryptToken } from "./member-calendar.ts";
import { googleUrl } from "./urls.ts";
import { outsideFetch } from "../mocks/outside.ts";

// Revokes a member's Google Calendar connection with Google after they
// disconnect, then forgets the token and the Google account's id, so nothing of
// the connection is left in HQ. Google ends every connection the account has
// with HQ at once, so when it has been connected again meanwhile, by anyone,
// only the forgetting is done.

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const TIMEOUT_MS = 10_000;

const Payload = z.object({
  connectionId: z.string().min(1),
  token: z.string().min(1).optional(),
  googleAccountId: z.string().min(1).optional(),
});

export function revokeGoogleCalendar(
  deps: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Handler {
  return async ({ payload, step, db }) => {
    const { connectionId, token, googleAccountId } = Payload.parse(payload);
    const env = deps.env ?? process.env;
    await step("revoke", async () => {
      if (!token) return;
      if (googleAccountId) {
        const [connectedAgain] = await db
          .select({ id: signInMethods.id })
          .from(signInMethods)
          .where(
            and(
              eq(signInMethods.providerId, CALENDAR_PROVIDER),
              eq(signInMethods.accountId, googleAccountId),
            ),
          )
          .limit(1);
        if (connectedAgain) return;
      }
      const response = await (deps.fetch ?? outsideFetch)(
        googleUrl(REVOKE_URL, env),
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: await decryptToken(token, env),
          }).toString(),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      // 400 is Google's answer for a token that's already revoked or
      // expired: nothing is left to revoke.
      if (!response.ok && response.status !== 400) {
        throw new Error(`Google answered ${response.status}.`);
      }
    });
    await step("forget", async () => {
      await db
        .update(outbox)
        .set({ payload: { connectionId } })
        .where(eq(outbox.key, `google-calendar-revoke:${connectionId}`));
    });
  };
}
