import { createHash } from "node:crypto";
import { isMadeUp } from "../mocks/on.ts";
import { siteOf } from "../site.ts";

// HQ's own Google accounts: backend systems, set in the deployment's
// environment and nowhere in the app. Each has one variable, the address and
// its refresh token together, so one can't be changed without the other.
// `pnpm google-account` makes the value (scripts/google-account.ts).

export const GOOGLE_ACCOUNT_IDS = ["sending", "calendar", "files"] as const;
export type GoogleAccount = (typeof GOOGLE_ACCOUNT_IDS)[number];

export const isGoogleAccount = (value: unknown): value is GoogleAccount =>
  (GOOGLE_ACCOUNT_IDS as readonly unknown[]).includes(value);

type Env = Record<string, string | undefined>;

export const GOOGLE_ACCOUNTS: Record<
  GoogleAccount,
  {
    label: string;
    /** The environment variable that holds it. */
    setting: string;
    /** The permissions HQ needs as this account. */
    scopes: string[];
  }
> = {
  sending: {
    label: "Sending account",
    setting: "GOOGLE_SENDING_ACCOUNT",
    scopes: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.readonly",
    ],
  },
  calendar: {
    label: "Calendar account",
    setting: "GOOGLE_CALENDAR_ACCOUNT",
    scopes: [
      "https://www.googleapis.com/auth/calendar.app.created",
      "https://www.googleapis.com/auth/calendar.acls",
      // Reading calendars others share with the chapter.
      "https://www.googleapis.com/auth/calendar.events.readonly",
    ],
  },
  files: {
    label: "Files account",
    setting: "GOOGLE_FILES_ACCOUNT",
    // Only files HQ made, and the folder picked for it.
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  },
};

/** What to run to get a new value for an account's variable. */
export const commandFor = (account: GoogleAccount) =>
  `pnpm google-account ${account}`;

/** The value of an account's variable. */
export const accountValue = (email: string, refreshToken: string) =>
  `${email}:${refreshToken}`;

// Google's tokens have no spaces or colons.
const VALUE = /^([^\s:@<>",]+@[^\s:@<>",]+\.[^\s:@<>",]+):([^\s:]+)$/;

export type AccountInUse = {
  email: string;
  refreshToken: string;
  /** Names this access in the database, which never holds the token. */
  tokenHash: string;
};

/**
 * The account as it's set, or null when its variable is missing or malformed.
 * On the live site one of the mocks', whose address or token is made up, is
 * neither: it could send nothing.
 */
export function googleAccount(
  account: GoogleAccount,
  env: Env = process.env,
): AccountInUse | null {
  const value = VALUE.exec(env[GOOGLE_ACCOUNTS[account].setting]?.trim() ?? "");
  if (!value) return null;
  const [, email, refreshToken] = value as unknown as [string, string, string];
  if (
    siteOf(env) === "live" &&
    (/@example\.test$/i.test(email) || isMadeUp(refreshToken))
  )
    return null;
  return {
    email,
    refreshToken,
    // A token works only with the client it was given to, so with another
    // client what Google said about it no longer counts.
    tokenHash: createHash("sha256")
      .update(`${env.GOOGLE_INTERNAL_CLIENT_ID ?? ""}\n${refreshToken}`)
      .digest("base64url"),
  };
}

export const googleAddress = (
  account: GoogleAccount,
  env: Env = process.env,
): string | null => googleAccount(account, env)?.email ?? null;

/** Whether two addresses are the same account's. */
export const sameAddress = (one: string, other: string) =>
  one.toLowerCase() === other.toLowerCase();

/** What's wrong with how an account is set, or null. Names only, never a value. */
export function accountProblem(
  account: GoogleAccount,
  env: Env = process.env,
): string | null {
  if (googleAccount(account, env)) return null;
  const { setting } = GOOGLE_ACCOUNTS[account];
  return `${setting} ${env[setting] ? "isn't a value the command gave" : "is missing"}. Run \`${commandFor(account)}\` on a computer with the app's code, save what it gives as ${setting} in the app's settings on Vercel, then redeploy.`;
}

export const accountProblems = (env: Env = process.env): string[] =>
  GOOGLE_ACCOUNT_IDS.flatMap((id) => accountProblem(id, env) ?? []);
