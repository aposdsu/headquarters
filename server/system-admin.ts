import { and, eq, ne, sql } from "drizzle-orm";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { getSessionCookie } from "better-auth/cookies";
import { SYSTEM_LOGIN, SYSTEM_LOGIN_HEADER } from "../lib/sign-in.ts";
import type { getAuth } from "./auth.ts";
import type { Database } from "./db/index.ts";
import { accounts, sessions } from "./db/schema.ts";
import { forgetOtherDevices } from "./notifications/devices.ts";

// The system admin login: one account outside the chapter, made by the
// recovery command, signing in on its own page (/system/sign-in) and always
// with two-step sign-in. It and chapter accounts never use each other's login.

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

async function isSystemAdminAccount(db: Database, accountId: string) {
  const [account] = await db
    .select({ isSystemAdmin: accounts.isSystemAdmin })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  return account?.isSystemAdmin ?? false;
}

/** Better Auth's before hook for the system admin login's rules. */
export async function systemAdminRules(db: Database, ctx: HookContext) {
  const body = (ctx.body ?? {}) as Record<string, unknown>;

  if (ctx.path === "/sign-in/email") {
    const { email, password } = body;
    if (typeof email !== "string" || typeof password !== "string") return;
    const systemLogin = ctx.headers?.get(SYSTEM_LOGIN_HEADER) === SYSTEM_LOGIN;
    const [account] = await db
      .select({ isSystemAdmin: accounts.isSystemAdmin })
      .from(accounts)
      .where(sql`lower(${accounts.email}) = ${email.trim().toLowerCase()}`);
    if (!account || account.isSystemAdmin === systemLogin) return;
    // The same answer as a wrong password, after the same work, so neither
    // login says which kind of account an address has.
    await ctx.context.password.hash(password);
    throw new APIError("UNAUTHORIZED", {
      message: "Invalid email or password",
      code: "INVALID_EMAIL_OR_PASSWORD",
    });
  }

  // Better Auth's own setup is the system admin's. Members set up through
  // HQ's, which follows the system admin's rules (server/two-step-auth.ts).
  if (ctx.path === "/two-factor/enable") {
    // Only an authenticator app: Better Auth would turn emailed codes on at
    // once, with no code checked, so a password alone would finish setup.
    if (body.method !== undefined && body.method !== "totp") {
      throw new APIError("BAD_REQUEST");
    }
    const session = await getSessionFromCtx(ctx);
    if (!session || !(await isSystemAdminAccount(db, session.user.id))) {
      throw new APIError("NOT_FOUND");
    }
  }

  // Every sign-in asks for a code: no device is remembered.
  if (ctx.path.startsWith("/two-factor/") && body.trustDevice) {
    throw new APIError("BAD_REQUEST");
  }
}

/**
 * Who is opening the system admin's pages: the system admin with two-step
 * sign-in done ("ready"), the system admin still to set it up ("setup"), a
 * chapter account ("member"), or nobody.
 */
export async function systemAdminVisit(
  headers: Headers,
  db: Database,
  auth: Pick<ReturnType<typeof getAuth>, "api">,
): Promise<{
  status: "ready" | "setup" | "member" | "signed-out";
  /** The system admin login's email, once it's signed in. */
  email?: string;
}> {
  // Past the 5-minute cookie cache: these are HQ's most powerful pages, so a
  // session the recovery command ended stops working at once.
  const session = await auth.api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
  if (!session) return { status: "signed-out" };
  const [account] = await db
    .select({
      isSystemAdmin: accounts.isSystemAdmin,
      twoFactorEnabled: accounts.twoFactorEnabled,
    })
    .from(accounts)
    .where(eq(accounts.id, session.user.id));
  if (!account?.isSystemAdmin) return { status: "member" };
  return {
    status: account.twoFactorEnabled ? "ready" : "setup",
    email: session.user.email,
  };
}

/**
 * Better Auth's after hook: once two-step sign-in is set up, every other
 * session the account has ends. They were started with only the password (on
 * another device, say, before setup finished), so they mustn't become full
 * sessions now that it's on. Setup is the one code check made while signed
 * in; a sign-in's check comes with no session cookie.
 */
export async function endPasswordOnlySessions(db: Database, ctx: HookContext) {
  // With only emailed codes, setup checks one of those instead.
  if (
    ctx.path !== "/two-factor/verify-totp" &&
    ctx.path !== "/two-factor/verify-otp"
  )
    return;
  const made = ctx.context.newSession;
  if (!made || !ctx.headers || !getSessionCookie(ctx.headers)) return;
  // A wrong code can still renew the session, which looks like a new one.
  if (ctx.context.returned instanceof APIError) return;
  await db.transaction(async (tx) => {
    await tx
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, made.user.id),
          ne(sessions.token, made.session.token),
        ),
      );
    await forgetOtherDevices(tx, ctx, made.user.id);
  });
}
