import { and, eq, isNull, sql } from "drizzle-orm";
import { BASE_ERROR_CODES } from "better-auth";
import { APIError, type createAuthMiddleware } from "better-auth/api";
import { RESET_REQUIRED } from "../lib/sign-in.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { accounts, members, sessions, signInMethods } from "./db/schema.ts";
import { hasGoogleSignIn } from "./email-change.ts";
import { SIGN_IN_PROVIDER } from "./google/sign-in.ts";
import { checksCode } from "./sign-in-limits.ts";
import {
  askingAccount,
  backFromGoogle,
  waitingAccount,
} from "./two-step-auth.ts";

/** Why there's nothing an officer could reset. */
export type ResetBlock = "never-signed-in" | "nothing-set";

export type ResetOffer = {
  /** Null when there is something to reset. */
  blocked: ResetBlock | null;
  /**
   * Whether the member signs in with Google: as well as a password, or only.
   * Only, too, once a reset disconnected it, until they set a password.
   */
  google: "too" | "only" | null;
};

/**
 * What an officer's reset would do to how this member signs in. An account is
 * made when someone accepts their invitation, so a member without one has
 * never signed in.
 */
export async function resetOffer(
  db: Database,
  memberId: string,
): Promise<ResetOffer> {
  const rows = await db
    .select({
      accountId: members.accountId,
      provider: signInMethods.providerId,
      resetAt: accounts.passwordResetForcedAt,
    })
    .from(members)
    .leftJoin(accounts, eq(accounts.id, members.accountId))
    .leftJoin(signInMethods, eq(signInMethods.userId, members.accountId))
    .where(eq(members.id, memberId));
  if (!rows[0]?.accountId) return { blocked: "never-signed-in", google: null };
  const has = (provider: string) => rows.some((r) => r.provider === provider);
  const password = has("credential");
  if (has(SIGN_IN_PROVIDER)) {
    return { blocked: null, google: password ? "too" : "only" };
  }
  if (password) return { blocked: null, google: null };
  // Reset before they set a password: another reset sends another link.
  return rows[0].resetAt
    ? { blocked: null, google: "only" }
    : { blocked: "nothing-set", google: null };
}

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * The stored password (its hash) as each sign-in began, by the request. It's
 * kept only here, until the request ends, and never written anywhere. Null for
 * an account with none.
 */
const began = new WeakMap<Request, Map<string, string | null>>();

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
 * Better Auth's before hook for a code that finishes a sign-in, or setting up
 * two-step sign-in: remembers the account's password, as `refuseForcedReset`
 * does for the password itself. A browser can be signed in and still hold a
 * code step someone else left open, so each account's is kept under its id.
 */
export async function rememberPassword(db: Database, ctx: HookContext) {
  if (!ctx.request || !checksCode(ctx.path)) return;
  const hashes = new Map<string, string | null>();
  for (const id of [await askingAccount(ctx), await waitingAccount(ctx)]) {
    if (id) hashes.set(id, await storedPassword(db, id));
  }
  began.set(ctx.request, hashes);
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
      accountId: accounts.id,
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
  if (ctx.request) {
    began.set(ctx.request, new Map([[account.accountId, account.hash]]));
  }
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

/** The sign-in page's own words for a sign-in with Google that didn't work. */
const googleRefused = () =>
  new APIError("UNAUTHORIZED", { code: "signed_out_meanwhile" });

/**
 * Better Auth's hook after a session is saved: notes when the account signed
 * in, or ends the session if what it began with stopped counting meanwhile.
 *
 * - A new password, compared with the one the sign-in began with. It's saved
 *   before the sessions end, so a session saved too late to be ended there
 *   finds it here.
 * - Google sign-in disconnected, by a new password or a change of email.
 * - An officer's reset, until a new password is set: no session is kept, one
 *   that replaces a signed-in member's included. A reset takes the account
 *   before it ends the sessions, so this waits for one being saved.
 */
export async function recordSignIn(
  db: Database,
  session: { id: string; userId: string },
  ctx: HookContext | null,
) {
  const end = async () => {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    // Better Auth turns two-step sign-in on before it replaces the session, and
    // checks the app off after, so stopping here would leave it half set up.
    if (ctx?.context.session && checksCode(ctx.path)) {
      await db
        .update(accounts)
        .set({ twoFactorEnabled: false })
        .where(eq(accounts.id, session.userId));
    }
  };
  const password = ctx?.path === "/sign-in/email";
  const google = !!ctx && backFromGoogle(ctx);

  const before = ctx?.request && began.get(ctx.request)?.get(session.userId);
  const newPassword =
    before !== undefined &&
    before !== (await storedPassword(db, session.userId));
  if (newPassword || (google && !(await hasGoogleSignIn(db, session.userId)))) {
    await end();
    throw google ? googleRefused() : password ? wrongPassword() : signInAgain();
  }

  const [signedIn] = await db
    .update(accounts)
    .set({ lastSignedInAt: now() })
    .where(
      and(
        eq(accounts.id, session.userId),
        isNull(accounts.passwordResetForcedAt),
      ),
    )
    .returning({ id: accounts.id });
  if (signedIn) return;
  await end();
  throw google ? googleRefused() : password ? resetRequired() : signInAgain();
}
