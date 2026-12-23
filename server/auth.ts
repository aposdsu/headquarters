import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { twoFactor } from "better-auth/plugins/two-factor";
import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../lib/new-password.ts";
import { now } from "./clock.ts";
import { getDb, type Database } from "./db/index.ts";
import {
  accounts,
  members,
  rateLimits,
  sessions,
  signInMethods,
  twoFactors,
  verifications,
} from "./db/schema.ts";
import {
  RESET_EMAIL_KIND,
  RESET_LINK_MINUTES,
  resetEmailKey,
} from "./email/password-reset.ts";
import {
  CODE_MINUTES,
  TWO_STEP_CODE_KIND,
  twoStepCodeKey,
} from "./email/two-step-code.ts";
import { isOn } from "./features/check.ts";
import { nextCookiesWhenSignedIn } from "./next-cookies.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
  primaryCalendarUser,
  TOKEN_URL,
} from "./google/member-calendar.ts";
import { ADDING_SCOPE, addingSwitchedOn } from "./google/member-copies.ts";
import {
  googleSignInUser,
  SIGN_IN_PROVIDER,
  SIGN_IN_SCOPES,
  signInAvailable,
} from "./google/sign-in.ts";
import { googleConsentOrigin, googleUrl } from "./google/urls.ts";
import {
  deliverSoon,
  queueSideEffect,
  transactionThenDeliver,
} from "./jobs/outbox.ts";
import { loadAccess } from "./permissions/check.ts";
import { forgetSignedOutDevice } from "./notifications/devices.ts";
import { refuseForcedReset } from "./forced-reset.ts";
import { refuseRemovedMember } from "./members/removal.ts";
import { endSessions, endSessionsAfterPasswordChange } from "./sessions.ts";
import {
  floodLimits,
  forgetWrongPasswords,
  giveSignInTryBack,
  takeSignInTry,
} from "./sign-in-limits.ts";
import {
  endPasswordOnlySessions,
  isSystemAdminAccount,
  systemAdminRules,
} from "./system-admin.ts";
import {
  hqTwoStep,
  twoStepAfterPassword,
  twoStepRules,
} from "./two-step-auth.ts";
import { staticAppName } from "../lib/reading-page.ts";
import { localPath } from "../lib/sign-in.ts";

export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH };
/** How long a link to set a new password works. */
export const RESET_LINK_SECONDS = RESET_LINK_MINUTES * 60;

/**
 * HQ's Better Auth settings. Better Auth reads its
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
        twoFactor: twoFactors,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // HQ is invite-only: accounts are made by HQ's own code (server/accounts.ts).
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      // Forgot password. Better Auth makes the one-time token, answers
      // the same whether or not the address has an account, and calls this
      // only when it has one. The email goes through the outbox so a Gmail outage can't lose it.
      resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
      sendResetPassword: async ({ user, url }) => {
        // Only the recovery command gives the system admin login a new
        // password. Better Auth has answered as it does for any address.
        if (await isSystemAdminAccount(db, user.id)) return;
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
      // A new password signs out every device.
      revokeSessionsOnPasswordReset: true,
      // A new password ends a reset an officer forced, and push on the
      // devices it signed out.
      onPasswordReset: async ({ user }) => {
        await transactionThenDeliver(db, async (tx) => {
          await tx
            .update(accounts)
            .set({ passwordResetForcedAt: null })
            .where(eq(accounts.id, user.id));
          await endSessions(tx, user.id);
          await forgetWrongPasswords(tx, user.email);
        });
      },
    },
    // Names live on the member record and email changes need a confirmation
    // link, which HQ's own code sends, so Better Auth's own edit endpoints are off.
    // Disconnecting Google sign-in is HQ's own action, which keeps a way in.
    // Google's tokens are used only on the server, so no browser gets one.
    // Its ways of ending sessions are off too: they would leave push and
    // messages reaching a browser that was signed out.
    disabledPaths: [
      "/update-user",
      "/change-email",
      "/unlink-account",
      "/get-access-token",
      "/refresh-token",
      "/revoke-session",
      "/revoke-sessions",
      "/revoke-other-sessions",
    ],
    session: {
      // The session is read from the signed cookie for 5 minutes, so reading
      // it needs no query. Finding the member also looks the session's row up,
      // so an ended session is refused at once.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: floodLimits(db),
    account: {
      // Members' Google tokens are stored encrypted.
      encryptOAuthTokens: true,
      accountLinking: {
        // A member's Google Calendar can be any Google account, not only
        // their sign-in address. Google sign-in checks the address itself
        // (server/google/sign-in.ts).
        allowDifferentEmails: true,
        // A Google account signs in only once its member has connected it
        // from their account page, even when its address is theirs.
        disableImplicitLinking: true,
      },
    },
    // The Google id token isn't needed, so it isn't kept.
    databaseHooks: {
      session: {
        create: {
          // A member removed from the chapter can't sign in.
          before: async (session) => {
            await refuseRemovedMember(db, session.userId);
          },
          after: async (session) => {
            await db
              .update(accounts)
              .set({ lastSignedInAt: now() })
              .where(eq(accounts.id, session.userId));
          },
        },
      },
      account: {
        create: {
          before: async (account) => ({ data: { ...account, idToken: null } }),
        },
        update: {
          before: async (account) => ({ data: { ...account, idToken: null } }),
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        await takeSignInTry(db, ctx);
        await onlyLinkCalendars(db, ctx);
        await onlyWhileGoogleSignInIsOn(db, ctx);
        await systemAdminRules(db, ctx);
        await refuseForcedReset(db, ctx);
        await twoStepRules(db, ctx);
        await forgetSignedOutDevice(db, ctx);
      }),
      after: createAuthMiddleware(async (ctx) => {
        await giveSignInTryBack(db, ctx);
        await endPasswordOnlySessions(db, ctx);
        await endSessionsAfterPasswordChange(db, ctx);
        return twoStepAfterPassword(db, ctx);
      }),
    },
    plugins: [
      // Two-step sign-in with an authenticator app, emailed codes and backup
      // codes: always for the system admin login (server/system-admin.ts),
      // and for members as the system admin's rules say (server/two-step.ts).
      twoFactor({
        issuer: staticAppName(),
        otpOptions: {
          period: CODE_MINUTES,
          storeOTP: "hashed",
          // Through the outbox, like the reset link, so a Gmail outage
          // can't lose it.
          sendOTP: async ({ user, otp }) => {
            const requestId = crypto.randomUUID();
            await queueSideEffect(db, {
              key: twoStepCodeKey(requestId),
              kind: TWO_STEP_CODE_KIND,
              payload: {
                requestId,
                accountId: user.id,
                to: user.email,
                code: otp,
              },
            });
            waitUntil(deliverSoon());
          },
        },
      }),
      hqTwoStep(db),
      // A member's own Google Calendar: the external members project,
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
            // Asking for adding events later keeps what was granted before.
            authorizationUrlParams: { include_granted_scopes: "true" },
            getUserInfo: async (tokens) =>
              tokens.accessToken
                ? primaryCalendarUser(tokens.accessToken)
                : null,
            disableSignUp: true,
            disableImplicitSignUp: true,
          },
          // Signing in with Google, connected from the account page. The
          // same members project, asking only who the person is.
          {
            providerId: SIGN_IN_PROVIDER,
            clientId: process.env.GOOGLE_MEMBERS_CLIENT_ID ?? "",
            clientSecret: process.env.GOOGLE_MEMBERS_CLIENT_SECRET ?? "",
            authorizationUrl: `${googleConsentOrigin()}/o/oauth2/v2/auth`,
            tokenUrl: googleUrl(TOKEN_URL),
            scopes: SIGN_IN_SCOPES,
            getUserInfo: async (tokens) =>
              tokens.accessToken ? googleSignInUser(tokens.accessToken) : null,
            accountSubject: ({ profile }) => String(profile.sub),
            // Never makes an account: the sign-in page only finds one.
            disableSignUp: true,
            disableImplicitSignUp: true,
          },
        ],
      }),
      // Last, so cookies set by the plugins' own hooks (two-step sign-in's)
      // reach Next's cookie store too.
      nextCookiesWhenSignedIn(),
    ],
  } satisfies BetterAuthOptions;
}

/** What HQ's own requests that start a Google sign-in or connection send. */
const START_FIELDS = ["provider", "callbackURL", "errorCallbackURL"];

/**
 * Refuses a request to start one that sends anything HQ's own don't. Better
 * Auth reads much more from it, such as permissions to add, so what Google is
 * asked for, and what comes of it, is only what the settings above say. It
 * goes back only to one of HQ's own pages. `scopes` are the permissions it may
 * add to the settings'.
 */
function refuseOtherFields(body: unknown, scopes: string[] = []) {
  const sent = Object.entries((body ?? {}) as Record<string, unknown>);
  for (const [field, value] of sent) {
    const allowed =
      field === "scopes"
        ? Array.isArray(value) && value.every((s) => scopes.includes(s))
        : START_FIELDS.includes(field) &&
          (field === "provider" || isOwnPage(value));
    if (!allowed) throw new APIError("BAD_REQUEST");
  }
}

/** A path to one of HQ's pages, already in the form `localPath` gives it. */
const isOwnPage = (value: unknown) =>
  typeof value === "string" &&
  localPath(value) === value &&
  !value.startsWith("/api/");

/**
 * The calendar connection is only ever linked to a signed-in member, from
 * Google Calendar settings, while `calendar-reading` is on for them. It can't
 * sign anyone in, and it's removed only by disconnecting, which also revokes
 * it with Google (server/actions/google-calendar.ts).
 */
async function onlyLinkCalendars(
  db: Database,
  ctx: Parameters<typeof systemAdminRules>[1],
) {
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
    if (access && (await isOn(db, "calendar-reading", access))) {
      // Adding events is asked for too, once HQ adds them.
      const adding = await addingSwitchedOn(db);
      return refuseOtherFields(ctx.body, adding ? [ADDING_SCOPE] : []);
    }
  }
  throw new APIError("NOT_FOUND");
}

/**
 * Google sign-in's endpoints answer not found while its switch is off. Where a
 * member connects Google, the switch must also be on for them. Signing in
 * with it never creates an account (disableSignUp above), and the connection
 * only ever comes from the account page.
 */
async function onlyWhileGoogleSignInIsOn(
  db: Database,
  ctx: Parameters<typeof systemAdminRules>[1],
) {
  const body = (ctx.body ?? {}) as {
    provider?: unknown;
    providerId?: unknown;
  };
  const requested = ctx.path.startsWith("/callback/")
    ? ctx.params?.id
    : (body.provider ?? body.providerId);
  if (requested !== SIGN_IN_PROVIDER) return;
  if (ctx.path === "/link-social") {
    const session = await getSessionFromCtx(ctx);
    const [member] = session
      ? await db
          .select({ id: members.id })
          .from(members)
          .where(eq(members.accountId, session.user.id))
      : [];
    const access = member ? await loadAccess(db, member.id) : null;
    if (access && (await isOn(db, "google-sign-in", access))) {
      return refuseOtherFields(ctx.body);
    }
  } else if (
    ctx.path === "/sign-in/social" ||
    ctx.path.startsWith("/callback/")
  ) {
    if (await signInAvailable(db)) return refuseOtherFields(ctx.body);
  } else return;
  throw new APIError("NOT_FOUND");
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
