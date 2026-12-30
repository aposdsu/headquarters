import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  addOAuthServerContext,
  APIError,
  createAuthMiddleware,
  getOAuthState,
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
import { endGoogleCalendar } from "./actions/google-calendar.ts";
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
  rememberWhoResets,
  tellOfNewPassword,
} from "./email/password-changed.ts";
import {
  forgetResetLinks,
  RESET_EMAIL_KIND,
  RESET_LINK_MINUTES,
  resetEmailKey,
} from "./email/password-reset.ts";
import {
  CODE_MINUTES,
  TWO_STEP_CODE_KIND,
  twoStepCodeKey,
} from "./email/two-step-code.ts";
import { isOn, isOnForAnyone } from "./features/check.ts";
import { nextCookiesWhenSignedIn } from "./next-cookies.ts";
import {
  CALENDAR_PROVIDER,
  CALENDAR_SCOPES,
  primaryCalendarUser,
  TOKEN_URL,
} from "./google/member-calendar.ts";
import { tradeMembersCode } from "./google/members-code.ts";
import { ADDING_SCOPE, addingSwitchedOn } from "./google/member-copies.ts";
import { googleConnected } from "./google/connected.ts";
import {
  endGoogleSignIn,
  googleSignInUser,
  SIGN_IN_PROVIDER,
  SIGN_IN_SCOPES,
  signInAvailable,
} from "./google/sign-in.ts";
import { googleConsentUrl, googleUrl } from "./google/urls.ts";
import {
  deliverSoon,
  queueSideEffect,
  transactionThenDeliver,
} from "./jobs/outbox.ts";
import { loadAccess } from "./permissions/check.ts";
import { forgetSignedOutDevice } from "./notifications/devices.ts";
import {
  recordSignIn,
  refuseForcedReset,
  rememberPassword,
} from "./forced-reset.ts";
import { refuseRemovedMember } from "./members/removal.ts";
import {
  endPasswordOnlySessions,
  endSessions,
  endSessionsAfterPasswordChange,
} from "./sessions.ts";
import {
  floodLimits,
  forgetCodesForNewPassword,
  forgetWrongPasswords,
  giveSignInTryBack,
  takeSignInTry,
} from "./sign-in-limits.ts";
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
      // A new password ends a reset an officer forced, Google sign-in,
      // Google Calendar, and push on the devices it signed out.
      onPasswordReset: async ({ user }) => {
        await transactionThenDeliver(db, async (tx) => {
          await tx
            .update(accounts)
            .set({ passwordResetForcedAt: null })
            .where(eq(accounts.id, user.id));
          await endGoogleSignIn(tx, user.id);
          await endGoogleCalendar(tx, user.id);
          await endSessions(tx, user.id);
          await forgetWrongPasswords(tx, user.email);
          await forgetCodesForNewPassword(tx, user.id);
          // Until here the account counted as reset, so an officer's email
          // going out meanwhile made a link of its own.
          await forgetResetLinks(tx, user.id);
        });
      },
    },
    // Better Auth's endpoints that HQ's pages don't use are off for browsers.
    // The server can still call them itself, as it does to connect a member's
    // Google account.
    disabledPaths: [
      "/link-social",
      // A Google account's tokens and details are used only on the server.
      "/get-access-token",
      "/refresh-token",
      "/account-info",
      "/list-accounts",
      // Disconnecting Google sign-in is HQ's own action, which keeps a way in.
      "/unlink-account",
      // Setting up two-step sign-in shows its key once.
      "/two-factor/get-totp-uri",
      // Its ways of ending sessions would leave push and messages reaching a
      // browser that was signed out.
      "/list-sessions",
      "/revoke-session",
      "/revoke-sessions",
      "/revoke-other-sessions",
      "/update-session",
      "/verify-password",
      // Names live on the member record, and email changes need a confirmation
      // link, which HQ's own code sends.
      "/update-user",
      "/change-email",
      "/send-verification-email",
      "/verify-email",
      // HQ makes and deletes accounts itself.
      "/sign-up/email",
      "/delete-user",
      "/delete-user/callback",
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
          after: (session, ctx) => recordSignIn(db, session, ctx),
        },
      },
      account: {
        create: {
          before: async (account, ctx) => {
            await tellOfNewPassword(db, account, ctx);
            return { data: { ...account, idToken: null } };
          },
          after: (account) => googleConnected(db, account),
        },
        update: {
          before: async (account, ctx) => {
            await tellOfNewPassword(db, account, ctx);
            return { data: { ...account, idToken: null } };
          },
          after: (account) => googleConnected(db, account, { updated: true }),
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        await takeSignInTry(db, ctx);
        await onlyLinkCalendars(db, ctx);
        await onlyWhileGoogleSignInIsOn(db, ctx);
        await rememberWhatStarted(ctx);
        await memberTwoFactorRules(ctx);
        await refuseForcedReset(db, ctx);
        await rememberPassword(db, ctx);
        await twoStepRules(db, ctx);
        await forgetSignedOutDevice(db, ctx);
        await rememberWhoResets(ctx);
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
      // codes, for members as the system admin's rules say (server/two-step.ts).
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
            authorizationUrl: googleConsentUrl(),
            tokenUrl: googleUrl(TOKEN_URL),
            getToken: tradeMembersCode,
            scopes: CALENDAR_SCOPES,
            // A refresh token, so HQ can read later without asking again.
            accessType: "offline",
            prompt: "consent",
            // Asking for adding events later keeps what was granted before.
            authorizationUrlParams: { include_granted_scopes: "true" },
            // Only ever connected to a signed-in member (`link`).
            getUserInfo: async (tokens) =>
              tokens.accessToken && (await startedAs(CALENDAR_PROVIDER))?.link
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
            authorizationUrl: googleConsentUrl(),
            tokenUrl: googleUrl(TOKEN_URL),
            getToken: tradeMembersCode,
            scopes: SIGN_IN_SCOPES,
            getUserInfo: async (tokens) =>
              tokens.accessToken && (await startedAs(SIGN_IN_PROVIDER))
                ? googleSignInUser(tokens.accessToken)
                : null,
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

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * Members set two-step sign-in up through HQ's own endpoints, which follow
 * the system admin's rules (server/two-step-auth.ts), never Better Auth's.
 * Every sign-in asks for a code: no device is remembered.
 */
async function memberTwoFactorRules(ctx: HookContext) {
  if (ctx.path === "/two-factor/enable") throw new APIError("NOT_FOUND");
  const body = (ctx.body ?? {}) as Record<string, unknown>;
  if (ctx.path.startsWith("/two-factor/") && body.trustDevice) {
    throw new APIError("BAD_REQUEST");
  }
}

/**
 * Keeps which kind of Google sign-in or connection a request starts, on the
 * server, until Google sends the browser back and `startedAs` reads it. Each
 * finishes only as the kind it started as.
 */
async function rememberWhatStarted(ctx: HookContext) {
  if (ctx.path !== "/sign-in/social" && ctx.path !== "/link-social") return;
  const { provider } = (ctx.body ?? {}) as { provider?: unknown };
  const session =
    ctx.path === "/link-social" ? await getSessionFromCtx(ctx) : null;
  await addOAuthServerContext({
    startedFor: provider,
    sessionId: session?.session.id,
  });
}

/** What was started, if it was `provider`'s. */
async function startedAs(provider: string) {
  const state = await getOAuthState();
  return state?.serverContext?.startedFor === provider ? state : null;
}

/** What HQ's own requests that start a Google sign-in or connection send. */
const START_FIELDS = ["provider", "callbackURL", "errorCallbackURL"];

/**
 * Takes only what HQ's own requests send, so what Google is asked for is what
 * the settings above say. It goes back to one of HQ's own pages. `scopes` are
 * the permissions a request may add to the settings'.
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

/** Longer than any of HQ's own, their queries included. */
const LONGEST_PATH = 2_000;

/**
 * A path to one of HQ's pages, in the form `localPath` gives it, once nothing
 * in it is encoded anymore.
 */
function isOwnPage(value: unknown): boolean {
  if (typeof value !== "string" || value.length > LONGEST_PATH) return false;
  if (localPath(value) !== value) return false;
  let path = value.split("?")[0]!;
  for (;;) {
    let plain: string;
    try {
      plain = decodeURIComponent(path);
    } catch {
      return false;
    }
    const page = localPath(plain);
    // localPath answers "/" for what it refuses.
    if (page === "/" && plain !== "/") return false;
    if (/^\/api(\/|$)/i.test(page)) return false;
    if (plain === path) return true;
    path = plain;
  }
}

/**
 * The calendar connection is only ever linked to a signed-in member, from
 * Google Calendar settings, while `calendar-reading` is on for them. It can't
 * sign anyone in, and it's removed only by disconnecting, which also revokes
 * it with Google (server/actions/google-calendar.ts).
 */
async function onlyLinkCalendars(db: Database, ctx: HookContext) {
  const body = (ctx.body ?? {}) as {
    provider?: unknown;
    providerId?: unknown;
  };
  if (ctx.path.startsWith("/callback/")) {
    if (ctx.params?.id !== CALENDAR_PROVIDER) return;
    // It may have been switched off while they were on Google's screen.
    if (await isOnForAnyone(db, "calendar-reading")) return;
    throw new APIError("NOT_FOUND");
  }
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
async function onlyWhileGoogleSignInIsOn(db: Database, ctx: HookContext) {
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
