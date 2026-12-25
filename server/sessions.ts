import { isAPIError, type createAuthMiddleware } from "better-auth/api";
import { and, eq, like, ne } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { sessions, verifications } from "./db/schema.ts";
import { transactionThenDeliver } from "./jobs/outbox.ts";
import { sessionsEnded } from "./messages/access.ts";
import { forgetDevices, thisDevice } from "./notifications/devices.ts";

// The one place HQ ends sessions, so everything that has to stop with them
// always does.

export type HookContext = Parameters<
  Parameters<typeof createAuthMiddleware>[0]
>[0];

/** A browser that stays signed in, by its session's id or token, and its own push address. */
export type KeptBrowser = {
  sessionId?: string;
  token?: string;
  device?: string | null;
};

/**
 * Signs an account out everywhere, or everywhere but in one browser. A sign-in
 * waiting for its code is ended too, so it can't finish afterwards. Push
 * reaches a device whether or not anyone is signed in on it, so it stops on
 * every device but that browser's own. Their connections to the messages
 * service close as well, and a browser that's still signed in opens a new one.
 */
export async function endSessions(
  tx: Database,
  accountId: string,
  { sessionId, token, device }: KeptBrowser = {},
): Promise<void> {
  await tx
    .delete(sessions)
    .where(
      and(
        eq(sessions.userId, accountId),
        sessionId ? ne(sessions.id, sessionId) : undefined,
        token ? ne(sessions.token, token) : undefined,
      ),
    );
  await tx
    .delete(verifications)
    .where(
      and(
        eq(verifications.value, accountId),
        like(verifications.identifier, "2fa-%"),
      ),
    );
  await forgetDevices(tx, accountId, device);
  await sessionsEnded(tx, accountId);
}

/**
 * Signs an account out everywhere but in the browser asking, which Better Auth
 * has just given a new session. Push stops there too when it doesn't say which
 * device it is.
 */
export async function endOtherSessions(
  db: Database,
  ctx: HookContext,
  made: { user: { id: string }; session: { token: string } },
) {
  await transactionThenDeliver(db, (tx) =>
    endSessions(tx, made.user.id, {
      token: made.session.token,
      device: thisDevice(ctx),
    }),
  );
}

/**
 * Better Auth's after hook: once two-step sign-in is set up, every other
 * session the account has ends. They were started with only the password (on
 * another device, say, before setup finished), so they mustn't become full
 * sessions now that it's on. Setup is the one code check made while signed
 * in: Better Auth has looked the request's session up by now, and a sign-in's
 * check has none, whatever cookies the browser still holds.
 */
export async function endPasswordOnlySessions(db: Database, ctx: HookContext) {
  // With only emailed codes, setup checks one of those instead.
  if (
    ctx.path !== "/two-factor/verify-totp" &&
    ctx.path !== "/two-factor/verify-otp"
  )
    return;
  const made = ctx.context.newSession;
  if (!made || !ctx.context.session) return;
  // A wrong code can still renew the session, which looks like a new one.
  if (isAPIError(ctx.context.returned)) return;
  await endOtherSessions(db, ctx, made);
}

/**
 * Better Auth's after hook: changing the password signs the other devices out.
 * Better Auth has deleted their sessions by then, and this stops what goes
 * with them.
 */
export async function endSessionsAfterPasswordChange(
  db: Database,
  ctx: HookContext,
) {
  if (ctx.path !== "/change-password") return;
  const { revokeOtherSessions } = (ctx.body ?? {}) as Record<string, unknown>;
  const made = ctx.context.newSession;
  // A refused change can still renew the session, which looks like a new one.
  if (!revokeOtherSessions || !made) return;
  if (isAPIError(ctx.context.returned)) return;
  await endOtherSessions(db, ctx, made);
}
