import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { BASE_ERROR_CODES } from "better-auth";
import { APIError, type createAuthMiddleware } from "better-auth/api";
import { RESET_REQUIRED } from "../lib/sign-in.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { accounts, members, sessions, signInMethods } from "./db/schema.ts";
import { SIGN_IN_PROVIDER } from "./google/sign-in.ts";
import { checksCode } from "./sign-in-limits.ts";
import { finishesPasswordSignIn, waitingAccount } from "./two-step-auth.ts";

/** Why a member has no password to reset. */
export type ResetBlock = "google-only" | "never-signed-in" | "no-password";

/**
 * Why an officer can't reset this member's password, or null when they can.
 * An account is made when someone accepts their invitation, so a member
 * without one has never signed in.
 */
export async function resetBlockedBy(
  db: Database,
  memberId: string,
): Promise<ResetBlock | null> {
  const rows = await db
    .select({
      accountId: members.accountId,
      provider: signInMethods.providerId,
    })
    .from(members)
    .leftJoin(signInMethods, eq(signInMethods.userId, members.accountId))
    .where(eq(members.id, memberId));
  if (!rows[0]?.accountId) return "never-signed-in";
  const has = (provider: string) => rows.some((r) => r.provider === provider);
  if (has("credential")) return null;
  return has(SIGN_IN_PROVIDER) ? "google-only" : "no-password";
}

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * The stored password (its hash) as each sign-in began, by the request. It's
 * kept only here, until the request ends, and never written anywhere.
 */
const began = new WeakMap<Request, string>();

async function storedPassword(db: Database, accountId: string) {
  const [method] = await db
    .select({ hash: signInMethods.password })
    .from(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, accountId),
        eq(signInMethods.providerId, "credential"),
      ),
    );
  return method?.hash ?? null;
}

/**
 * Better Auth's before hook for the code after a password: remembers the
 * password it followed, as `refuseForcedReset` does for the password itself.
 */
export async function rememberPassword(db: Database, ctx: HookContext) {
  if (!ctx.request || !(await finishesPasswordSignIn(ctx))) return;
  const accountId = await waitingAccount(ctx);
  const hash = accountId && (await storedPassword(db, accountId));
  if (hash) began.set(ctx.request, hash);
}

/**
 * Better Auth's before hook for a password an officer reset. The old password
 * no longer signs in; whoever enters it is told to set a new one. A wrong
 * password gets the ordinary answer, so this never says which accounts were
 * reset to someone who doesn't know the password.
 */
export async function refuseForcedReset(db: Database, ctx: HookContext) {
  if (ctx.path !== "/sign-in/email") return;
  const { email, password } = (ctx.body ?? {}) as Record<string, unknown>;
  if (typeof email !== "string" || typeof password !== "string") return;
  const [account] = await db
    .select({
      hash: signInMethods.password,
      forcedAt: accounts.passwordResetForcedAt,
    })
    .from(accounts)
    .innerJoin(
      signInMethods,
      and(
        eq(signInMethods.userId, accounts.id),
        eq(signInMethods.providerId, "credential"),
      ),
    )
    .where(sql`lower(${accounts.email}) = ${email.trim().toLowerCase()}`);
  if (!account?.hash) return;
  if (ctx.request) began.set(ctx.request, account.hash);
  if (!account.forcedAt) return;
  if (!(await ctx.context.password.verify({ hash: account.hash, password }))) {
    return;
  }
  throw resetRequired();
}

/** Better Auth's own answer to a wrong password. */
const wrongPassword = () =>
  APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);

/** As for a code step that ran out: they sign in again, and are told why then. */
const signInAgain = () =>
  new APIError("UNAUTHORIZED", { code: "INVALID_TWO_FACTOR_COOKIE" });

const resetRequired = () =>
  new APIError("FORBIDDEN", {
    message: "Set a new password to sign in.",
    code: RESET_REQUIRED,
  });

/**
 * Better Auth's hook after a session is saved: notes when the account signed
 * in, or ends the session if the password changed or was reset meanwhile.
 *
 * - A sign-in with a password, or the code after one, can have begun with the
 *   password before a new one. The new one is saved before the sessions end,
 *   so a session saved too late to be ended there finds it here.
 * - It can also have begun before an officer reset the password. A reset takes
 *   the account before it ends the sessions, so this waits for one being saved.
 * - Changing the password and setting up two-step sign-in replace the session
 *   of someone signed in, which a reset can have ended meanwhile.
 *
 * Google sign-in doesn't use the password, so it carries on.
 */
export async function recordSignIn(
  db: Database,
  session: { id: string; userId: string },
  ctx: HookContext | null,
) {
  const end = () => db.delete(sessions).where(eq(sessions.id, session.id));
  const password = ctx?.path === "/sign-in/email";
  const code = !!ctx && (await finishesPasswordSignIn(ctx));

  const before = ctx?.request && began.get(ctx.request);
  if (before && before !== (await storedPassword(db, session.userId))) {
    await end();
    throw password ? wrongPassword() : signInAgain();
  }

  const { passwordResetForcedAt: forcedAt } = accounts;
  const replaced = ctx?.context.session?.session.createdAt;
  const [signedIn] = await db
    .update(accounts)
    .set({ lastSignedInAt: now() })
    .where(
      and(
        eq(accounts.id, session.userId),
        password || code
          ? isNull(forcedAt)
          : replaced && or(isNull(forcedAt), lt(forcedAt, new Date(replaced))),
      ),
    )
    .returning({ id: accounts.id });
  if (signedIn) return;
  await end();
  // Better Auth turns two-step sign-in on before it replaces the session, and
  // checks the app off after, so stopping here would leave it half set up.
  if (replaced && !password && checksCode(ctx.path)) {
    await db
      .update(accounts)
      .set({ twoFactorEnabled: false })
      .where(eq(accounts.id, session.userId));
  }
  throw password ? resetRequired() : signInAgain();
}
