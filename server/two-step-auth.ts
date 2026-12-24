import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getAuthoritativeSessionFromCtx,
  getSessionFromCtx,
  sensitiveSessionMiddleware,
  isAPIError,
} from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import {
  generateRandomString,
  symmetricDecrypt,
  symmetricEncrypt,
} from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { localPath, maskEmail } from "../lib/sign-in.ts";
import { BACKUP_CODE_COUNT, INVALID_CODE } from "../lib/two-step.ts";
import { staticAppName } from "../lib/reading-page.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { accounts, twoFactors } from "./db/schema.ts";
import { SIGN_IN_PROVIDER } from "./google/sign-in.ts";
import { apartSince } from "./members/sign-in-guard.ts";
import { checksCode, takeCodeTry, takeEmailedCode } from "./sign-in-limits.ts";
import { checkTotp, totpUri } from "./totp.ts";
import {
  hasAuthenticatorApp,
  twoStepRule,
  type TwoStepRule,
} from "./two-step.ts";

// Members' two-step sign-in on top of Better Auth's twoFactor plugin. The
// plugin asks for the code after a password; HQ adds what it doesn't do: the
// system admin's rules deciding who is asked, the code after signing in with
// Google, setting up while signing in, and changing the authenticator app
// while the old one keeps working.

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/** Better Auth's cookie for a sign-in waiting for its second step. */
const TWO_FACTOR_COOKIE = "two_factor";
/** How long that step lasts, as Better Auth's own: 10 minutes. */
const STEP_SECONDS = 10 * 60;
/** How the name of a sign-in waiting for its code starts when Google began it. */
const FROM_GOOGLE = "2fa-google-";

const notFound = () => new APIError("NOT_FOUND");

/** The account a sign-in waiting for its code belongs to, from its cookie. */
async function waitingAccount(ctx: HookContext): Promise<string | null> {
  const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE);
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (!identifier) return null;
  const waiting =
    await ctx.context.internalAdapter.findVerificationValue(identifier);
  if (!waiting || waiting.expiresAt <= now()) return null;
  return waiting.value;
}

/** Whether this request is the code after a password, which finishes a sign-in. */
export async function finishesPasswordSignIn(
  ctx: HookContext,
): Promise<boolean> {
  if (!checksCode(ctx.path)) return false;
  const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE);
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  return !!identifier && !identifier.startsWith(FROM_GOOGLE);
}

/**
 * Whoever is asking: the signed-in account, or one signing in. Read from the
 * database, as Better Auth does for a code: the browser's own copy of a session
 * is trusted for a few minutes after it ends, and could be another account's.
 */
async function askingAccount(ctx: HookContext): Promise<string | null> {
  const session = await getAuthoritativeSessionFromCtx(ctx);
  return session?.user.id ?? (await waitingAccount(ctx));
}

/** Better Auth's before hook: who may use its two-step endpoints. */
export async function twoStepRules(db: Database, ctx: HookContext) {
  await mayUseTwoStep(db, ctx);
  const sends = ctx.path === "/two-factor/send-otp";
  if (!sends && !checksCode(ctx.path)) return;
  // Counted once it's known they may, so a refusal says nothing new.
  const id = await askingAccount(ctx);
  if (!id) return;
  await (sends ? takeEmailedCode(db, id) : takeCodeTry(db, ctx.path, id));
}

async function mayUseTwoStep(db: Database, ctx: HookContext) {
  switch (ctx.path) {
    // Turning it off is only for members it's optional for. The system
    // admin's is always on.
    case "/two-factor/disable": {
      const session = await getSessionFromCtx(ctx);
      const rule = session && (await twoStepRule(db, session.user.id));
      if (!rule || rule.systemAdmin || rule.level !== "optional") {
        throw notFound();
      }
      return;
    }
    // Emailed codes while the rules allow them, and for a member who set up
    // with only those, so they aren't locked out when the kinds change.
    case "/two-factor/send-otp":
    case "/two-factor/verify-otp": {
      const id = await askingAccount(ctx);
      const rule = id && (await twoStepRule(db, id));
      if (!id || !rule || !(await mayEmailCodes(db, id, rule)))
        throw notFound();
      return;
    }
    case "/two-factor/generate-backup-codes": {
      const session = await getSessionFromCtx(ctx);
      const rule = session && (await twoStepRule(db, session.user.id));
      if (!rule || rule.level === "off") throw notFound();
      return;
    }
  }
}

/** Where a sign-in goes when the rules require setting up first. */
export const SETUP_PATH = "/two-step/setup";

/**
 * Whether an account may get emailed codes. Someone with an authenticator app
 * gets none for a day after an officer changed their email; for someone with
 * only emailed codes they're the one way in.
 */
async function mayEmailCodes(db: Database, id: string, rule: TwoStepRule) {
  if (rule.level === "off" || rule.systemAdmin) return false;
  if (!(await hasAuthenticatorApp(db, id))) return rule.email || rule.setUp;
  if (!rule.email) return false;
  const [account] = await db
    .select({ changedAt: accounts.emailChangedByOfficerAt })
    .from(accounts)
    .where(eq(accounts.id, id));
  return !account?.changedAt || account.changedAt <= apartSince();
}

/**
 * Better Auth's after hook for signing in with a password, before its
 * two-step plugin's. A member who set two-step sign-in up isn't asked for a
 * code while their rule is Off; what they set up stays for when it's turned
 * on. A member the rules require it of, who hasn't set it up, gets
 * `twoStepSetup` in the answer: the sign-in page opens setup, and until it's
 * done the session opens nothing else.
 */
export async function twoStepAfterPassword(db: Database, ctx: HookContext) {
  if (ctx.path !== "/sign-in/email") return;
  const made = ctx.context.newSession;
  if (!made) return;
  const rule = await twoStepRule(db, made.user.id);
  if (!rule || rule.systemAdmin) return;
  if (made.user.twoFactorEnabled) {
    if (rule.level !== "off") return;
    ctx.context.setNewSession({
      ...made,
      user: { ...made.user, twoFactorEnabled: false },
    });
    return;
  }
  const returned = ctx.context.returned;
  if (rule.level === "required" && isPlainAnswer(returned)) {
    return ctx.json({ ...returned, twoStepSetup: true });
  }
}

const isPlainAnswer = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !isAPIError(value) &&
  !(value instanceof Response);

/**
 * After Google signs a member in, the same second step a password gets: the
 * new session is ended and Better Auth's two-step cookie is set, as its
 * plugin does after a password, and the code step opens.
 */
async function askAfterGoogle(db: Database, ctx: HookContext) {
  const made = ctx.context.newSession;
  if (!made) return;
  const rule = await twoStepRule(db, made.user.id);
  if (!rule || rule.level === "off") return;
  if (!made.user.twoFactorEnabled) {
    if (rule.level === "required") throw ctx.redirect(SETUP_PATH);
    return;
  }

  deleteSessionCookie(ctx, true);
  await ctx.context.internalAdapter.deleteSession(made.session.token);
  ctx.context.setNewSession(null);
  const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE, {
    maxAge: STEP_SECONDS,
  });
  const identifier = `${FROM_GOOGLE}${generateRandomString(20)}`;
  const expiresAt = new Date(now().getTime() + STEP_SECONDS * 1000);
  await ctx.context.internalAdapter.createVerificationValue({
    value: made.user.id,
    identifier,
    expiresAt,
  });
  // The plugin counts wrong codes against this.
  await ctx.context.internalAdapter.createVerificationValue({
    value: "0",
    identifier: `2fa-attempts-${identifier}`,
    expiresAt,
  });
  await ctx.setSignedCookie(
    cookie.name,
    identifier,
    ctx.context.secret,
    cookie.attributes,
  );
  // Where Google's sign-in was going, kept for after the code.
  const returned = ctx.context.returned;
  const location = isAPIError(returned)
    ? new Headers(returned.headers).get("location")
    : null;
  const url = location ? new URL(location, ctx.context.baseURL) : null;
  const next = localPath(url ? url.pathname + url.search : null);
  throw ctx.redirect(
    next === "/" ? "/two-step" : `/two-step?next=${encodeURIComponent(next)}`,
  );
}

function newBackupCodes() {
  return Array.from({ length: BACKUP_CODE_COUNT }, () => {
    const code = generateRandomString(10, "a-z", "0-9", "A-Z");
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}

/** Whether an account has backup codes left. */
async function hasBackupCodes(
  db: Database,
  accountId: string,
  key: HookContext["context"]["secretConfig"],
): Promise<boolean> {
  const [row] = await db
    .select({ sealed: twoFactors.backupCodes })
    .from(twoFactors)
    .where(eq(twoFactors.userId, accountId));
  if (!row) return false;
  try {
    const codes: unknown = JSON.parse(
      await symmetricDecrypt({ key, data: row.sealed }),
    );
    return Array.isArray(codes) && codes.length > 0;
  } catch {
    // None that can't be read would be taken, either.
    return false;
  }
}

/** A sign-in's session is fresh enough to set up without the password again. */
function isFresh(ctx: HookContext, createdAt: Date) {
  const freshAge = ctx.context.sessionConfig.freshAge;
  return now().getTime() - new Date(createdAt).getTime() < freshAge * 1000;
}

/** The waiting change of an account's authenticator app. */
export const changeKey = (accountId: string) => `two-step-change-${accountId}`;
/** Wrong codes allowed for one new authenticator app before starting again. */
const CHANGE_TRIES = 5;

/** HQ's own two-step endpoints and hooks, as a Better Auth plugin. */
export function hqTwoStep(db: Database) {
  const secretKey = (ctx: HookContext) => ctx.context.secretConfig;
  return {
    id: "hq-two-step",
    endpoints: {
      /**
       * What the code step offers a sign-in waiting for it: the
       * authenticator app (when one is set up), backup codes (while some are
       * left), emailed codes (when allowed) and where they go, masked.
       */
      twoStepChallenge: createAuthEndpoint(
        "/two-step/challenge",
        { method: "GET" },
        async (ctx) => {
          const id = await waitingAccount(ctx);
          const rule = id && (await twoStepRule(db, id));
          if (!id || !rule) throw new APIError("UNAUTHORIZED");
          return ctx.json({
            app: await hasAuthenticatorApp(db, id),
            backup: await hasBackupCodes(db, id, secretKey(ctx)),
            email: await mayEmailCodes(db, id, rule),
            to: maskEmail(rule.address),
          });
        },
      ),

      /**
       * Starts setting up: a new authenticator key and backup codes, which
       * work once Better Auth's verify-totp (or, with only emailed codes,
       * verify-otp) checks a code. The password is asked for, except straight
       * after signing in when the rules require setup before anything else.
       */
      twoStepSetup: createAuthEndpoint(
        "/two-step/setup",
        {
          method: "POST",
          body: z.object({ password: z.string().optional() }),
          use: [sensitiveSessionMiddleware],
        },
        async (ctx) => {
          const { session, user } = ctx.context.session;
          const rule = await twoStepRule(db, user.id);
          if (!rule || rule.systemAdmin || rule.level === "off" || rule.setUp) {
            throw notFound();
          }
          const signingIn =
            rule.level === "required" && isFresh(ctx, session.createdAt);
          if (!signingIn)
            await ctx.context.password.checkPassword(user.id, ctx);

          const key = secretKey(ctx);
          // A setup started in the last few minutes carries on with the same
          // key, so opening the page again (or twice at once) doesn't change
          // the key the app was just given. The lock makes two requests at
          // once take turns.
          const { secret, codes } = await db.transaction(async (tx) => {
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtext(${user.id}))`,
            );
            const [started] = await tx
              .select()
              .from(twoFactors)
              .where(eq(twoFactors.userId, user.id));
            if (
              started &&
              !started.verified &&
              now().getTime() - started.setUpAt.getTime() < STEP_SECONDS * 1000
            ) {
              return {
                secret: await symmetricDecrypt({ key, data: started.secret }),
                codes: JSON.parse(
                  await symmetricDecrypt({ key, data: started.backupCodes }),
                ) as string[],
              };
            }
            const secret = generateRandomString(32);
            const codes = newBackupCodes();
            await tx.delete(twoFactors).where(eq(twoFactors.userId, user.id));
            await tx.insert(twoFactors).values({
              id: generateRandomString(32),
              userId: user.id,
              secret: await symmetricEncrypt({ key, data: secret }),
              backupCodes: await symmetricEncrypt({
                key,
                data: JSON.stringify(codes),
              }),
              verified: false,
              setUpAt: now(),
            });
            return { secret, codes };
          });
          return ctx.json({
            totpURI: totpUri(secret, staticAppName(), user.email),
            backupCodes: codes,
          });
        },
      ),

      /**
       * Changing the authenticator app: a new key, kept aside until a code
       * from it is checked, so the current app keeps working until then.
       */
      twoStepChange: createAuthEndpoint(
        "/two-step/change",
        {
          method: "POST",
          body: z.object({ password: z.string() }),
          use: [sensitiveSessionMiddleware],
        },
        async (ctx) => {
          const { user } = ctx.context.session;
          const rule = await twoStepRule(db, user.id);
          if (!rule || rule.systemAdmin || rule.level === "off" || !rule.app) {
            throw notFound();
          }
          if (!rule.setUp) throw notFound();
          await ctx.context.password.checkPassword(user.id, ctx);
          const secret = generateRandomString(32);
          const identifier = changeKey(user.id);
          await ctx.context.internalAdapter.deleteVerificationByIdentifier(
            identifier,
          );
          await ctx.context.internalAdapter.createVerificationValue({
            identifier,
            value: JSON.stringify({
              secret: await symmetricEncrypt({
                key: secretKey(ctx),
                data: secret,
              }),
              tries: 0,
            }),
            expiresAt: new Date(now().getTime() + STEP_SECONDS * 1000),
          });
          return ctx.json({
            totpURI: totpUri(secret, staticAppName(), user.email),
          });
        },
      ),

      /** Checks a code from the new app, then makes it the one that works. */
      twoStepChangeVerify: createAuthEndpoint(
        "/two-step/change/verify",
        {
          method: "POST",
          body: z.object({ code: z.string() }),
          use: [sensitiveSessionMiddleware],
        },
        async (ctx) => {
          const { user } = ctx.context.session;
          const identifier = changeKey(user.id);
          const pending =
            await ctx.context.internalAdapter.findVerificationValue(identifier);
          if (!pending || pending.expiresAt <= now()) {
            throw new APIError("BAD_REQUEST", { code: "CHANGE_EXPIRED" });
          }
          const { secret: sealed, tries } = JSON.parse(pending.value) as {
            secret: string;
            tries: number;
          };
          const secret = await symmetricDecrypt({
            key: secretKey(ctx),
            data: sealed,
          });
          await ctx.context.internalAdapter.deleteVerificationByIdentifier(
            identifier,
          );
          if (!checkTotp(secret, ctx.body.code)) {
            if (tries + 1 < CHANGE_TRIES) {
              await ctx.context.internalAdapter.createVerificationValue({
                identifier,
                value: JSON.stringify({ secret: sealed, tries: tries + 1 }),
                expiresAt: pending.expiresAt,
              });
            }
            throw new APIError("UNAUTHORIZED", { code: INVALID_CODE });
          }
          await db
            .update(twoFactors)
            .set({
              secret: sealed,
              verified: true,
              failedVerificationCount: 0,
              lockedUntil: null,
              setUpAt: now(),
            })
            .where(eq(twoFactors.userId, user.id));
          return ctx.json({ status: true });
        },
      ),
    },
    hooks: {
      after: [
        {
          matcher: (ctx) =>
            ctx.path === `/callback/${SIGN_IN_PROVIDER}` ||
            (ctx.path === "/callback/:id" &&
              ctx.params?.id === SIGN_IN_PROVIDER),
          handler: createAuthMiddleware((ctx) => askAfterGoogle(db, ctx)),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
