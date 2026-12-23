import { and, eq, inArray, ne } from "drizzle-orm";
import { APIError, type createAuthMiddleware } from "better-auth/api";
import { PUSH_DEVICE_HEADER } from "../../lib/push-device.ts";
import type { Database } from "../db/index.ts";
import { members, pushSubscriptions } from "../db/schema.ts";

// Push reaches a device whether or not anyone is signed in on it, so whenever
// HQ ends a member's sessions on purpose, those devices stop getting it too.
// A session doesn't say which device it's on: the browser names its own.

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

const ofAccount = (db: Database, accountId: string) =>
  inArray(
    pushSubscriptions.memberId,
    db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.accountId, accountId)),
  );

const thisDevice = (ctx: HookContext) =>
  ctx.headers?.get(PUSH_DEVICE_HEADER) || null;

/** Stops push on every device of the account's member, but the one kept if any. */
export async function forgetDevices(
  db: Database,
  accountId: string,
  kept?: string | null,
) {
  await db
    .delete(pushSubscriptions)
    .where(
      and(
        ofAccount(db, accountId),
        kept ? ne(pushSubscriptions.endpoint, kept) : undefined,
      ),
    );
}

/** Stops push on every device but the one asking, or on all when it doesn't say which it is. */
export async function forgetOtherDevices(
  db: Database,
  ctx: HookContext,
  accountId: string,
) {
  await forgetDevices(db, accountId, thisDevice(ctx));
}

/** Better Auth's before hook: signing out stops push on the device, while the session still says whose it is. */
export async function forgetSignedOutDevice(db: Database, ctx: HookContext) {
  if (ctx.path !== "/sign-out") return;
  const endpoint = thisDevice(ctx);
  if (!endpoint) return;
  // Read as sign-out itself does. Better Auth's usual check can renew the
  // session's cookies, and those would outlive the sign-out.
  const token = await ctx.getSignedCookie(
    ctx.context.authCookies.sessionToken.name,
    ctx.context.secret,
  );
  const session =
    token && (await ctx.context.internalAdapter.findSession(token));
  if (!session) return;
  await db
    .delete(pushSubscriptions)
    .where(
      and(
        ofAccount(db, session.user.id),
        eq(pushSubscriptions.endpoint, endpoint),
      ),
    );
}

/** Better Auth's after hook: changing the password signs the other devices out, so push stops there. */
export async function forgetAfterPasswordChange(
  db: Database,
  ctx: HookContext,
) {
  if (ctx.path !== "/change-password") return;
  const { revokeOtherSessions } = (ctx.body ?? {}) as Record<string, unknown>;
  const made = ctx.context.newSession;
  // A refused change can still renew the session, which looks like a new one.
  if (!revokeOtherSessions || !made) return;
  if (ctx.context.returned instanceof APIError) return;
  await forgetOtherDevices(db, ctx, made.user.id);
}
