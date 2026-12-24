import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { APIError, type createAuthMiddleware } from "better-auth/api";
import { RESET_REQUIRED } from "../lib/sign-in.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { accounts, members, sessions, signInMethods } from "./db/schema.ts";
import { SIGN_IN_PROVIDER } from "./google/sign-in.ts";
import { finishesPasswordSignIn } from "./two-step-auth.ts";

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
 * Better Auth's before hook for a password an officer reset. The old password
 * no longer signs in; whoever enters it is told to set a new one. A wrong
 * password gets the ordinary answer, so this never says which accounts were
 * reset to someone who doesn't know the password.
 */
export async function refuseForcedReset(db: Database, ctx: HookContext) {
  if (ctx.path !== "/sign-in/email") return;
  const { email, password } = (ctx.body ?? {}) as Record<string, unknown>;
  if (typeof email !== "string" || typeof password !== "string") return;
  const [forced] = await db
    .select({ hash: signInMethods.password })
    .from(accounts)
    .innerJoin(
      signInMethods,
      and(
        eq(signInMethods.userId, accounts.id),
        eq(signInMethods.providerId, "credential"),
      ),
    )
    .where(
      and(
        sql`lower(${accounts.email}) = ${email.trim().toLowerCase()}`,
        isNotNull(accounts.passwordResetForcedAt),
      ),
    );
  if (!forced?.hash) return;
  if (!(await ctx.context.password.verify({ hash: forced.hash, password }))) {
    return;
  }
  throw resetRequired();
}

const resetRequired = () =>
  new APIError("FORBIDDEN", {
    message: "Set a new password to sign in.",
    code: RESET_REQUIRED,
  });

/**
 * Better Auth's hook after a session is saved: notes when the account signed
 * in. A sign-in with a password, or the code after one, can have begun before
 * an officer reset it, so its session ends here. A reset takes the account
 * before it ends the sessions, so this waits for one being saved. Google
 * sign-in doesn't use the password, so it carries on.
 */
export async function recordSignIn(
  db: Database,
  session: { id: string; userId: string },
  ctx: HookContext | null,
) {
  const password = ctx?.path === "/sign-in/email";
  const code = !!ctx && (await finishesPasswordSignIn(ctx));
  const [signedIn] = await db
    .update(accounts)
    .set({ lastSignedInAt: now() })
    .where(
      and(
        eq(accounts.id, session.userId),
        password || code ? isNull(accounts.passwordResetForcedAt) : undefined,
      ),
    )
    .returning({ id: accounts.id });
  if (signedIn) return;
  await db.delete(sessions).where(eq(sessions.id, session.id));
  if (password) throw resetRequired();
  // As for a code step that ran out: they sign in again, and are told then.
  throw new APIError("UNAUTHORIZED", { code: "INVALID_TWO_FACTOR_COOKIE" });
}
