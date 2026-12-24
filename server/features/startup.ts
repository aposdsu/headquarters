import type { ErrorClient } from "../errors.ts";
import {
  accountProblem,
  GOOGLE_ACCOUNT_IDS,
  GOOGLE_ACCOUNTS,
} from "../google/accounts.ts";
import { logError } from "../log.ts";
import { isMadeUp } from "../mocks/on.ts";
import { siteOf } from "../site.ts";

type Env = Record<string, string | undefined>;

/**
 * The variables production can't run without: the database addresses, the
 * sign-in secret and address, the Neon key and project for the hours alert,
 * and the QStash keys for background jobs. Add a name here when production
 * starts to depend on another one.
 */
const REQUIRED_IN_PRODUCTION = [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "NEON_API_KEY",
  "NEON_PROJECT_ID",
  "QSTASH_URL",
  "QSTASH_TOKEN",
  "QSTASH_CURRENT_SIGNING_KEY",
  "QSTASH_NEXT_SIGNING_KEY",
] as const;

/** Test addresses, test pages and every switch on or off, for the tests. */
const TEST_ONLY = [
  "GOOGLE_TEST_URL",
  "GITHUB_TEST_URL",
  "NEON_API_URL",
  "R2_TEST_URL",
  "LINK_TEST_ADDRESS",
  "APP_TEST_PAGES",
  "APP_SWITCHES",
  "APP_MOCKS",
] as const;

/** The test-only settings that are set here. Names only, never values. */
export const testOnlySet = (env: Env) => TEST_ONLY.filter((name) => env[name]);

/**
 * Keys that reach a real outside service and so real people, each with the
 * setting that points its calls at a mock. One with none is never allowed.
 */
const REACHES_PEOPLE: [key: string, mock: string | null][] = [
  ["GOOGLE_INTERNAL_CLIENT_SECRET", "GOOGLE_TEST_URL"],
  ["GOOGLE_SENDING_ACCOUNT", "GOOGLE_TEST_URL"],
  ["GOOGLE_CALENDAR_ACCOUNT", "GOOGLE_TEST_URL"],
  ["GOOGLE_FILES_ACCOUNT", "GOOGLE_TEST_URL"],
  ["GOOGLE_MEMBERS_CLIENT_SECRET", "GOOGLE_TEST_URL"],
  ["GOOGLE_API_KEY", "GOOGLE_TEST_URL"],
  ["GITHUB_APP_PRIVATE_KEY", "GITHUB_TEST_URL"],
  ["QSTASH_TOKEN", null],
  ["VAPID_PRIVATE_KEY", null],
];

/** The dev site keeps files in a real bucket of its own; a computer with mocks has none. */
const FILES: (typeof REACHES_PEOPLE)[number] = [
  "R2_SECRET_ACCESS_KEY",
  "R2_TEST_URL",
];

/**
 * Refuses to start where mocks are on, the dev site or a computer with
 * APP_MOCKS=1, with a key that could reach someone real.
 */
export function checkNoRealKeys(env: Env): void {
  const isDevSite = siteOf(env) === "dev";
  const place = isDevSite ? "Vercel's Preview environment" : ".env.local";
  for (const [key, mock] of isDevSite
    ? REACHES_PEOPLE
    : [...REACHES_PEOPLE, FILES]) {
    // A server can come past here twice, with the mocks' own keys by then.
    if (!env[key] || isMadeUp(env[key])) continue;
    if (mock && env.APP_TEST_PAGES === "1" && env[mock]) continue;
    throw new Error(
      `${isDevSite ? "The dev site" : "HQ with APP_MOCKS=1"} won't start with ${key}, which reaches a real service. Take it out of ${place}${mock ? `, or set APP_TEST_PAGES=1 and ${mock} so it goes to the mock` : ""}.`,
    );
  }
}

/**
 * Refuses to start HQ in production when a required variable is missing, or
 * with a test-only setting such as APP_SWITCHES (every switch on or off, for
 * CI), and the dev site with a key that reaches someone real. Names only, never
 * values. Called from instrumentation.ts.
 */
export function checkTestSettings(env: Env): void {
  if (siteOf(env) === "dev") checkNoRealKeys(env);
  if (env.VERCEL_ENV !== "production") return;
  const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `HQ won't start in production without ${missing.join(", ")}. Set each one under Settings › Environment Variables for the Production environment in Vercel, then redeploy.`,
    );
  }
  const [name] = testOnlySet(env);
  if (name) {
    throw new Error(
      `${name} is a test-only setting. HQ won't start with it in production.`,
    );
  }
}

/**
 * Says what's wrong with how HQ's own Google accounts are set when the live
 * site starts, which it does all the same: without them email, calendar changes
 * and uploads wait, and everything else works. One that was never set only goes
 * in the log. A value that can't be right is a mistake someone just made, so it
 * goes to whoever looks after HQ. Names only, never values.
 */
export function reportGoogleAccounts(env: Env, errors: ErrorClient): void {
  for (const account of GOOGLE_ACCOUNT_IDS) {
    const problem = accountProblem(account, env);
    if (!problem) continue;
    logError("One of HQ's Google accounts can't be used", new Error(problem));
    if (env[GOOGLE_ACCOUNTS[account].setting]) {
      errors.captureException(new Error(problem));
    }
  }
}
