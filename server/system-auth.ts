import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { eq } from "drizzle-orm";
import { staticAppName } from "../lib/reading-page.ts";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../lib/new-password.ts";
import { SYSTEM_AUTH_PATH, SYSTEM_COOKIE_PREFIX } from "../lib/sign-in.ts";
import { now } from "./clock.ts";
import { getDb, type Database } from "./db/index.ts";
import {
  rateLimits,
  systemAdmins,
  systemAdminSessions,
  systemAdminSignInMethods,
  systemAdminTwoFactors,
  systemAdminVerifications,
} from "./db/schema.ts";
import { recordLockout, recordSignInStep } from "./logs/sign-ins.ts";
import { nextCookiesWhenSignedIn } from "./next-cookies.ts";
import {
  floodLimits,
  giveSignInTryBack,
  takeSignInTry,
} from "./sign-in-limits.ts";
import {
  endSystemPasswordOnlySessions,
  systemAdminRules,
} from "./system-admin.ts";

/**
 * The system admins' own Better Auth: its own tables, its own cookies (named
 * with their own prefix) and its own address, so a system admin is never a
 * member account. One browser can be signed in to both, and signing out of one
 * leaves the other. It has only what the system admin's sign-in page uses: a
 * password, then an authenticator app's code or a backup code, always.
 */
export function systemAuthOptions(db: Database) {
  return {
    basePath: SYSTEM_AUTH_PATH,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: systemAdmins,
        session: systemAdminSessions,
        account: systemAdminSignInMethods,
        verification: systemAdminVerifications,
        twoFactor: systemAdminTwoFactors,
        rateLimit: rateLimits,
      },
    }),
    advanced: { cookiePrefix: SYSTEM_COOKIE_PREFIX },
    emailAndPassword: {
      enabled: true,
      // System admins are added by another system admin or the recovery
      // command, which set their password through HQ's own code.
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    session: {
      // Every request reads the session's row, so a removed system admin's
      // session stops working at once on every device.
      cookieCache: { enabled: false },
    },
    rateLimit: floodLimits(db),
    databaseHooks: {
      session: {
        create: {
          after: async (session) => {
            await db
              .update(systemAdmins)
              .set({ lastSignedInAt: now() })
              .where(eq(systemAdmins.id, session.userId));
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        await recordLockout(db, ctx, async () => {
          await systemAdminRules(ctx);
          await takeSignInTry(db, ctx, "system");
        });
      }),
      after: createAuthMiddleware(async (ctx) => {
        await recordSignInStep(db, ctx);
        await giveSignInTryBack(db, ctx, "system");
        await endSystemPasswordOnlySessions(db, ctx);
      }),
    },
    plugins: [
      // An authenticator app and backup codes. No emailed codes: none are set
      // up here, and the system admins' sign-in never offers them.
      twoFactor({ issuer: staticAppName() }),
      // Last, so cookies set by the two-step plugin's hooks reach Next's
      // cookie store too.
      nextCookiesWhenSignedIn(),
    ],
  } satisfies BetterAuthOptions;
}

export function createSystemAuth(db: Database) {
  return betterAuth(systemAuthOptions(db));
}

let auth: ReturnType<typeof createSystemAuth> | undefined;

/** The system admins' Better Auth, made on first use like the database connection. */
export function getSystemAuth() {
  auth ??= createSystemAuth(getDb());
  return auth;
}
