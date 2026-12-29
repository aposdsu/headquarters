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
  PASSWORD_LINK_MINUTES,
  queueSystemAdminLinkEmail,
} from "./email/system-admin-link.ts";
import { queueSystemAdminSignInEmail } from "./email/system-admin-sign-in.ts";
import { transactionThenDeliver } from "./jobs/outbox.ts";
import { appUrl } from "./jobs/qstash.ts";
import {
  floodLimits,
  forgetWrongPasswords,
  giveSignInTryBack,
  takeSignInTry,
} from "./sign-in-limits.ts";
import {
  endSystemAdminSessions,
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
      // Forgot password: a link that sets a new password and nothing else. The
      // authenticator app's code is still asked at sign-in, so the mailbox
      // alone gets nobody in. Better Auth answers the same whether or not the
      // address is a system admin's, and calls this only for one.
      resetPasswordTokenExpiresIn: PASSWORD_LINK_MINUTES * 60,
      sendResetPassword: async ({ user, url }) => {
        const [admin] = await db
          .select({
            email: systemAdmins.email,
            firstName: systemAdmins.firstName,
            setUp: systemAdmins.twoFactorEnabled,
          })
          .from(systemAdmins)
          .where(eq(systemAdmins.id, user.id));
        // One who isn't set up yet, or was reset, uses their setup link: a
        // password set here would let whoever reads their mailbox choose the
        // authenticator app that signs in as them.
        if (!admin?.setUp) return;
        await transactionThenDeliver(db, (tx) =>
          queueSystemAdminLinkEmail(tx, {
            what: "password",
            to: admin.email,
            firstName: admin.firstName,
            // Straight to the page that sets it: the page's own form checks
            // the token, so nothing but setting a password uses it up.
            url: appUrl(
              `/system/reset-password?token=${new URL(url).pathname.split("/").pop()}`,
            ),
          }),
        );
      },
      // A new password signs out every device, and tells them it changed.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        await transactionThenDeliver(db, async (tx) => {
          await endSystemAdminSessions(tx, user.id);
          await forgetWrongPasswords(tx, user.email, "system");
          await queueSystemAdminSignInEmail(tx, {
            news: "password",
            firstName:
              (user as { firstName?: string | null }).firstName ?? null,
            by: null,
            to: user.email,
          });
        });
      },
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
