import { createHash } from "node:crypto";
import type { BetterAuthOptions } from "better-auth";
import {
  APIError,
  getAuthoritativeSessionFromCtx,
  getIP,
  isAPIError,
  type createAuthMiddleware,
} from "better-auth/api";
import { eq, inArray, like } from "drizzle-orm";
import { TOO_MANY_TODAY, tooManyResets } from "../lib/sign-in.ts";
import type { Database } from "./db/index.ts";
import { rateLimits, twoFactors } from "./db/schema.ts";
import {
  giveTriesBack,
  LONGEST_SECONDS,
  takeTries,
  takeTry,
  type Limit,
} from "./rate-limit.ts";

// Limits on signing in. A whole meeting can share one network address, so what
// holds back guessing is counted by account, and by network with room for one.
// Typed addresses are counted before anything is looked up, so the answer is
// the same whether or not one has an account.

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

const MINUTE = 60;

/** Every request from one network together: only a flood reaches it. */
const FLOOD = { window: MINUTE, max: 1_500 };

/** What one network can do, for a rehearsal to compare a meeting with. */
export const ONE_NETWORK = {
  requestsAMinute: FLOOD.max,
  wrongPasswordsInTenMinutes: 300,
};

/** Better Auth's own limits, counted as HQ counts, in place of its built-in ones. */
export const floodLimits = (db: Database) =>
  ({
    // On everywhere, not only in production, so tests check the real limits.
    enabled: true,
    // Where Better Auth would count by itself: never in one server's memory.
    storage: "database",
    customStorage: {
      // Better Auth's key is the network, then the path. A path can be made up,
      // so a count for each would never stop adding rows.
      consume: async (key, { max, window }) => ({
        allowed: await takeTry(db, `flood|${key.split("|")[0]}`, {
          max,
          seconds: window,
        }),
        retryAfter: null,
      }),
    },
    customRules: {
      // Reading a session only reads a cookie; counting it would write to the
      // database on every check and keep it awake.
      "/get-session": false,
      // Two stars: one stops at a slash, so it matches no path at all.
      "**": FLOOD,
    },
  }) satisfies BetterAuthOptions["rateLimit"];

/** An address someone typed, not kept as they typed it. */
const typed = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/**
 * The network a request came from. Vercel sets the header Better Auth reads,
 * replacing any the browser sent.
 */
const network = (ctx: HookContext) =>
  (ctx.headers && getIP(ctx.headers, ctx.context.options)) ?? "unknown";

const field = (ctx: HookContext, name: string) => {
  const value = (ctx.body as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" ? value : undefined;
};

// The network's own limit comes first in each list: once it's reached, an
// address that was only made up leaves no row behind.

/**
 * Which sign-in is counted: a member's, or a system admin's at its own page.
 * The same email can have both, and one's wrong passwords never hold up the other.
 */
export type Login = "member" | "system";
const passwordKey = (email: string, login: Login) =>
  `${login === "system" ? "system-" : ""}password|${typed(email)}`;

/** Wrong passwords. Someone on one network can't use up another's tries. */
function signingIn(ctx: HookContext, email: string, login: Login): Limit[] {
  const account = passwordKey(email, login);
  const from = network(ctx);
  const seconds = 10 * MINUTE;
  return [
    // Many accounts tried with a password each.
    {
      key: `password-network|${from}`,
      max: ONE_NETWORK.wrongPasswordsInTenMinutes,
      seconds,
    },
    { key: `${account}|${from}`, max: 10, seconds },
    { key: `${account}|`, max: 30, seconds },
  ];
}

/** Links to set a new password. All count, since none says if it was sent. */
function askingForReset(ctx: HookContext, email: string): Limit[] {
  const account = typed(email);
  const seconds = 15 * MINUTE;
  return [
    { key: `reset-network|${network(ctx)}`, max: 200, seconds },
    { key: `reset|${account}`, max: 5, seconds },
    { key: `reset-today|${account}`, max: 20, seconds: LONGEST_SECONDS },
  ];
}

/** Wrong passwords where someone signed in is asked for theirs, on any screen. */
export const ownPassword = (accountId: string): Limit => ({
  key: `own-password|${accountId}`,
  max: 10,
  seconds: 10 * MINUTE,
});

/**
 * Wrong passwords for one system admin's address, from every network: the
 * sign-in page's own count, which their other screens asking for it share.
 */
export const systemAdminPasswordTries = (email: string): Limit => ({
  key: `${passwordKey(email, "system")}|`,
  max: 30,
  seconds: 10 * MINUTE,
});

/** Changing a password with the current one. Only changes that went through count. */
export const passwordChange = (accountId: string): Limit => ({
  key: `password-change-today|${accountId}`,
  max: 10,
  seconds: LONGEST_SECONDS,
});

/** Links to confirm a new sign-in email, first or sent again: as many as resets. */
const newEmailLinks = (memberId: string): Limit[] => [
  { key: `new-email|${memberId}`, max: 5, seconds: 15 * MINUTE },
  { key: `new-email-today|${memberId}`, max: 20, seconds: LONGEST_SECONDS },
];

/** Takes a try at one; why it can't go out when there's none left. */
export async function takeNewEmailLink(
  db: Database,
  memberId: string,
): Promise<string | null> {
  const refused = await takeTries(db, newEmailLinks(memberId));
  if (!refused) return null;
  return tooManyResets(
    refused.seconds === LONGEST_SECONDS ? TOO_MANY_TODAY : undefined,
  );
}

/** Each kind of code apart, so one used up leaves the others. */
const CODES = [
  "/two-factor/verify-totp",
  "/two-factor/verify-otp",
  "/two-factor/verify-backup-code",
  "/two-step/change/verify",
];
export const checksCode = (path: string) => CODES.includes(path);

const checking = (path: string, accountId: string): Limit[] => [
  { key: `code|${path}|${accountId}`, max: 10, seconds: 10 * MINUTE },
];

const asksForPassword = (ctx: HookContext) =>
  field(ctx, "password") !== undefined ||
  field(ctx, "currentPassword") !== undefined;

const changesPassword = (ctx: HookContext) =>
  ctx.path === "/change-password" && asksForPassword(ctx);

async function take(db: Database, limits: Limit[]): Promise<void> {
  const refused = await takeTries(db, limits);
  if (!refused) return;
  throw new APIError("TOO_MANY_REQUESTS", {
    message: "Too many tries",
    code: refused.seconds === LONGEST_SECONDS ? TOO_MANY_TODAY : undefined,
  });
}

/** Better Auth's before hook, ahead of anything that looks an account up. */
export async function takeSignInTry(
  db: Database,
  ctx: HookContext,
  login: Login = "member",
) {
  // HQ's own call, such as an officer's reset, is nobody's try.
  if (!ctx.request) return;
  const email = field(ctx, "email");
  if (ctx.path === "/sign-in/email") {
    if (email !== undefined) await take(db, signingIn(ctx, email, login));
  } else if (ctx.path === "/request-password-reset") {
    if (email !== undefined) await take(db, askingForReset(ctx, email));
  } else if (asksForPassword(ctx)) {
    // Read from the database, as Better Auth does here: the browser's own copy
    // of a session is trusted for a few minutes after it ends.
    const session = await getAuthoritativeSessionFromCtx(ctx);
    if (!session) return;
    const { id } = session.user;
    await take(db, [
      ownPassword(id),
      ...(changesPassword(ctx) ? [passwordChange(id)] : []),
    ]);
  }
}

/** A try at a two-step code, for whoever is signing in or signed in. */
export const takeCodeTry = (db: Database, path: string, accountId: string) =>
  take(db, checking(path, accountId));

/** Codes emailed to one account. The browser's own wait starts again on a reload. */
const emailedCodes = (accountId: string): Limit[] => [
  { key: `emailed-code|${accountId}`, max: 5, seconds: 10 * MINUTE },
  { key: `emailed-code-today|${accountId}`, max: 20, seconds: LONGEST_SECONDS },
];

/** Takes one of the codes that may be emailed. */
export const takeEmailedCode = (db: Database, accountId: string) =>
  take(db, emailedCodes(accountId));

/**
 * For an account whose two-step sign-in was reset: the codes it's emailed and
 * the ones it enters start again, Better Auth's own count of wrong ones too.
 */
export async function forgetCodes(db: Database, accountId: string) {
  const limits = [
    ...emailedCodes(accountId),
    ...CODES.flatMap((path) => checking(path, accountId)),
  ];
  await db.delete(rateLimits).where(
    inArray(
      rateLimits.key,
      limits.map(({ key }) => key),
    ),
  );
  await db
    .update(twoFactors)
    .set({ failedVerificationCount: 0, lockedUntil: null })
    .where(eq(twoFactors.userId, accountId));
}

/**
 * For someone who set a new password from a link: codes that whoever had the
 * old one was sent, or got wrong, don't hold them up. Only so often, so there's
 * still a most in a day.
 */
export async function forgetCodesForNewPassword(
  db: Database,
  accountId: string,
) {
  const again = { max: 3, seconds: LONGEST_SECONDS };
  if (await takeTry(db, `codes-again-today|${accountId}`, again)) {
    await forgetCodes(db, accountId);
  }
}

/**
 * Better Auth's after hook: only wrong passwords and codes count, and only
 * changes of password that weren't refused.
 */
export async function giveSignInTryBack(
  db: Database,
  ctx: HookContext,
  login: Login = "member",
) {
  if (!ctx.request) return;
  if (isAPIError(ctx.context.returned)) {
    const session =
      changesPassword(ctx) && (await getAuthoritativeSessionFromCtx(ctx));
    if (session) await giveTriesBack(db, [passwordChange(session.user.id)]);
    return;
  }
  if (ctx.path === "/sign-in/email") {
    const email = field(ctx, "email");
    if (email !== undefined)
      await giveTriesBack(db, signingIn(ctx, email, login));
    return;
  }
  const code = checksCode(ctx.path);
  if (!code && !asksForPassword(ctx)) return;
  const session =
    ctx.context.newSession ?? (await getAuthoritativeSessionFromCtx(ctx));
  if (!session) return;
  const { id } = session.user;
  await giveTriesBack(db, code ? checking(ctx.path, id) : [ownPassword(id)]);
}

/** For a new or reset password: nobody else's tries hold its owner up. */
export async function forgetWrongPasswords(
  db: Database,
  email: string,
  login: Login = "member",
) {
  await db
    .delete(rateLimits)
    .where(like(rateLimits.key, `${passwordKey(email, login)}|%`));
}
