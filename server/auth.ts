import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb, type Database } from "./db/index.ts";
import {
  accounts,
  rateLimits,
  sessions,
  signInMethods,
  verifications,
} from "./db/schema.ts";

/**
 * HQ's Better Auth settings (docs/adr/0002, 0004, 0012). Better Auth reads its
 * secret from BETTER_AUTH_SECRET and the app's address from BETTER_AUTH_URL.
 * Kept apart from createAuth so the end-to-end sign-in helper can build a
 * test-only instance with the same settings.
 */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export function authOptions(db: Database) {
  return {
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: accounts,
        session: sessions,
        account: signInMethods,
        verification: verifications,
        rateLimit: rateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // HQ is invite-only: accounts are made by HQ's own code (server/accounts.ts).
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    // Names live on the member record and email changes need a confirmation
    // link (their own ticket), so Better Auth's own edit endpoints are off.
    disabledPaths: ["/update-user", "/change-email"],
    session: {
      // Pages trust the signed cookie for 5 minutes before asking the
      // database again, so browsing doesn't keep Neon awake (docs/adr/0004).
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: {
      // On everywhere, not only in production, so tests check the real limits.
      // In the database, so every server instance shares the counts. Vercel
      // replaces X-Forwarded-For with the client's address, which Better
      // Auth reads by default.
      enabled: true,
      storage: "database",
      // Reading a session only reads a cookie; counting it would write to
      // the database on every check and keep Neon awake (docs/adr/0004).
      customRules: { "/get-session": false },
    },
    plugins: [nextCookies()],
  } satisfies BetterAuthOptions;
}

export function createAuth(db: Database) {
  return betterAuth(authOptions(db));
}

let auth: ReturnType<typeof createAuth> | undefined;

/** The app's Better Auth, made on first use like the database connection. */
export function getAuth() {
  auth ??= createAuth(getDb());
  return auth;
}
