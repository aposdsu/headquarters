import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../lib/new-password.ts";
import { getDb, type Database } from "./db/index.ts";
import {
  accounts,
  members,
  rateLimits,
  sessions,
  signInMethods,
  verifications,
} from "./db/schema.ts";
import { RESET_EMAIL_KIND, resetEmailKey } from "./email/password-reset.ts";
import { isOn } from "./features/check.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
  primaryCalendarUser,
  TOKEN_URL,
} from "./google/member-calendar.ts";
import { googleConsentOrigin, googleUrl } from "./google/urls.ts";
import { deliverSoon, queueSideEffect } from "./jobs/outbox.ts";
import { loadAccess } from "./permissions/check.ts";

export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH };
/** How long a link to set a new password works. */
export const RESET_LINK_SECONDS = 60 * 60;

/**
 * HQ's Better Auth settings (docs/adr/0002, 0004, 0012). Better Auth reads its
 * secret from BETTER_AUTH_SECRET and the app's address from BETTER_AUTH_URL.
 * Kept apart from createAuth so the end-to-end sign-in helper can build a
 * test-only instance with the same settings.
 */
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
      // Forgot password (#42). Better Auth makes the one-time token, answers
      // the same whether or not the address has an account, and calls this
      // only when it has one. The email goes through the outbox (docs/adr/0005).
      resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
      sendResetPassword: async ({ user, url }) => {
        const requestId = crypto.randomUUID();
        await queueSideEffect(db, {
          key: resetEmailKey(requestId),
          kind: RESET_EMAIL_KIND,
          payload: { requestId, accountId: user.id, url },
        });
        // After the answer: a call to QStash would make an address with an
        // account answer noticeably slower than one without. The insert
        // above still runs first, one quick write.
        waitUntil(deliverSoon());
      },
      // A new password signs out every device (DESIGN.md › Set a new password).
      revokeSessionsOnPasswordReset: true,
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
      customRules: {
        "/get-session": false,
        // DESIGN.md › Forgot password: 5 tries in 15 minutes.
        "/request-password-reset": { window: 15 * 60, max: 5 },
      },
    },
    account: {
      // Members' Google tokens are stored encrypted (docs/adr/0006).
      encryptOAuthTokens: true,
      accountLinking: {
        // A member's Google Calendar can be any Google account, not only
        // their sign-in address (DESIGN.md › Google Calendar settings).
        // Google sign-in, when it's built, checks the address itself.
        allowDifferentEmails: true,
      },
    },
    hooks: { before: onlyLinkCalendars(db) },
    plugins: [
      nextCookies(),
      // A member's own Google Calendar (#113): the external members project,
      // reading only, connected from Google Calendar settings.
      genericOAuth({
        config: [
          {
            providerId: CALENDAR_PROVIDER,
            clientId: process.env.GOOGLE_MEMBERS_CLIENT_ID ?? "",
            clientSecret: process.env.GOOGLE_MEMBERS_CLIENT_SECRET ?? "",
            authorizationUrl: `${googleConsentOrigin()}/o/oauth2/v2/auth`,
            tokenUrl: googleUrl(TOKEN_URL),
            scopes: CALENDAR_SCOPES,
            // A refresh token, so HQ can read later without asking again.
            accessType: "offline",
            prompt: "consent",
            getUserInfo: async (tokens) =>
              tokens.accessToken
                ? primaryCalendarUser(tokens.accessToken)
                : null,
            disableSignUp: true,
            disableImplicitSignUp: true,
          },
        ],
      }),
    ],
  } satisfies BetterAuthOptions;
}

/**
 * The calendar connection is only ever linked to a signed-in member, from
 * Google Calendar settings, while `calendar-reading` is on for them. It can't
 * sign anyone in, and it's removed only by disconnecting, which also revokes
 * it with Google (server/actions/google-calendar.ts).
 */
function onlyLinkCalendars(db: Database) {
  return createAuthMiddleware(async (ctx) => {
    const body = (ctx.body ?? {}) as {
      provider?: unknown;
      providerId?: unknown;
    };
    if ((body.provider ?? body.providerId) !== CALENDAR_PROVIDER) return;
    if (ctx.path === "/link-social") {
      const session = await getSessionFromCtx(ctx);
      const [member] = session
        ? await db
            .select({ id: members.id })
            .from(members)
            .where(eq(members.accountId, session.user.id))
        : [];
      const access = member ? await loadAccess(db, member.id) : null;
      if (access && (await isOn(db, "calendar-reading", access))) return;
    }
    throw new APIError("NOT_FOUND");
  });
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
