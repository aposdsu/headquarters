import { eq } from "drizzle-orm";
import { z } from "zod";
import { outbox } from "../db/schema.ts";
import type { Handler } from "../jobs/outbox.ts";
import { decryptToken } from "./member-calendar.ts";
import { googleUrl } from "./urls.ts";

// Revokes a member's Google Calendar connection with Google after they
// disconnect (#113, docs/adr/0008), then forgets the token, so nothing of
// the connection is left in HQ.

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const TIMEOUT_MS = 10_000;

const Payload = z.object({
  connectionId: z.string().min(1),
  token: z.string().min(1).optional(),
});

export function revokeGoogleCalendar(
  deps: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Handler {
  return async ({ payload, step, db }) => {
    const { connectionId, token } = Payload.parse(payload);
    const env = deps.env ?? process.env;
    await step("revoke", async () => {
      if (!token) return;
      const response = await (deps.fetch ?? fetch)(googleUrl(REVOKE_URL, env), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: await decryptToken(token, env),
        }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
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
