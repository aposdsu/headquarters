// The app's own Google accounts in tests. Each one is a setting of the server
// that holds its address and its refresh token. What Google later says about
// that token is kept in the database, under a hash of it.
import type { GoogleAccount } from "../../server/google/accounts.ts";

type Env = Record<string, string | undefined>;

export const ACCOUNT_SETTING = {
  sending: "GOOGLE_SENDING_ACCOUNT",
  calendar: "GOOGLE_CALENDAR_ACCOUNT",
  files: "GOOGLE_FILES_ACCOUNT",
} as const satisfies Record<GoogleAccount, string>;

/** The setting of an account that works, to put in a test's environment. */
export const accountSetting = (
  account: GoogleAccount,
  email: string,
  refreshToken = `refresh-${email}`,
): Record<string, string> => ({
  [ACCOUNT_SETTING[account]]: `${email}:${refreshToken}`,
});

/** The accounts of the servers the browser tests start. */
export const SERVER_ACCOUNTS: Record<GoogleAccount, string> = {
  sending: "notifications@example.test",
  calendar: "calendar@example.test",
  files: "files@example.test",
};

/** Those servers' settings for them (playwright.config.ts). */
export const SERVER_GOOGLE_ENV: Record<string, string> = {
  GOOGLE_INTERNAL_CLIENT_ID: "e2e-internal-client",
  GOOGLE_INTERNAL_CLIENT_SECRET: "e2e-internal-secret",
  ...accountSetting("sending", SERVER_ACCOUNTS.sending),
  ...accountSetting("calendar", SERVER_ACCOUNTS.calendar),
  ...accountSetting("files", SERVER_ACCOUNTS.files),
};

/**
 * What HQ has noted about the account's access: that Google ended it
 * (`brokenAt`), refused it a permission (`refusedAt`), or with neither, that it
 * works. `env` is the one the app under test runs with.
 */
export async function setAccess(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  account: GoogleAccount,
  noted: { brokenAt?: Date; refusedAt?: Date } = {},
  env: Env = SERVER_GOOGLE_ENV,
): Promise<void> {
  const { googleAccess } = await import("../../server/db/schema.ts");
  const { googleAccount } = await import("../../server/google/accounts.ts");
  const set = googleAccount(account, env);
  if (!set) throw new Error(`The ${account} account isn't set in this test.`);
  const values = {
    account,
    tokenHash: set.tokenHash,
    brokenAt: noted.brokenAt ?? null,
    refusedAt: noted.refusedAt ?? null,
  };
  await db
    .insert(googleAccess)
    .values(values)
    .onConflictDoUpdate({
      target: [googleAccess.account, googleAccess.tokenHash],
      set: values,
    });
}
