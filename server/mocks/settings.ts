import { createECDH, generateKeyPairSync } from "node:crypto";
import {
  accountValue,
  GOOGLE_ACCOUNT_IDS,
  GOOGLE_ACCOUNTS,
  type GoogleAccount,
} from "../google/accounts.ts";
import { siteOf } from "../site.ts";
import { isMadeUp } from "./on.ts";

// What a server with mocks runs with.

type Env = Record<string, string | undefined>;

/** HQ's own accounts, whose refresh tokens the mock Google takes from the start. */
export const OWN_ACCOUNTS: Record<
  GoogleAccount,
  { email: string; refreshToken: string }
> = {
  sending: {
    email: "hq-sending@example.test",
    refreshToken: "made-up-for-the-mocks-sending-token",
  },
  calendar: {
    email: "hq-calendar@example.test",
    refreshToken: "made-up-for-the-mocks-calendar-token",
  },
  files: {
    email: "hq-files@example.test",
    refreshToken: "made-up-for-the-mocks-files-token",
  },
};

/** Whether an address is a made-up person's: `example.test` can't get mail. */
export const isMadeUpAddress = (address: string) =>
  /^[^\s@<>",]+@example\.test$/i.test(address);

/** Named as the other made-up keys are, and still a key that can sign a push. */
const PUSH_PRIVATE_KEY = "made-up-for-the-mocks-push-key-nobody-holds";
function pushPublicKey(): string {
  const pair = createECDH("prime256v1");
  pair.setPrivateKey(PUSH_PRIVATE_KEY, "base64url");
  return pair.getPublicKey("base64url");
}

/**
 * Whether files go somewhere other than the mock: the dev site can have a real
 * bucket of its own, because Vercel takes no request as large as some files,
 * and the browser tests have a stand-in at an address of theirs.
 */
const keepsFilesElsewhere = (env: Env) =>
  (siteOf(env) === "dev" &&
    !!env.R2_SECRET_ACCESS_KEY &&
    !isMadeUp(env.R2_SECRET_ACCESS_KEY)) ||
  (env.APP_TEST_PAGES === "1" && !!env.R2_TEST_URL);

/**
 * A key the made-up GitHub App signs with, made once for each server. The words
 * before it name it as made up; a key is read from its first line of dashes.
 */
let githubKey: string | undefined;
function githubPrivateKey(): string {
  githubKey ??= `made-up-for-the-mocks-github-key\n${
    generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey
  }`;
  return githubKey;
}

/** The keys and addresses that go with the mocks. */
export function mockSettings(env: Env = process.env): Record<string, string> {
  const hosts = [env.VERCEL_BRANCH_URL, env.VERCEL_URL].flatMap((host) =>
    host ? [`https://${host}`] : [],
  );
  return {
    GOOGLE_INTERNAL_CLIENT_ID: "made-up-for-the-mocks-client",
    GOOGLE_INTERNAL_CLIENT_SECRET: "made-up-for-the-mocks-client-secret",
    GOOGLE_MEMBERS_CLIENT_ID: "made-up-for-the-mocks-members-client",
    GOOGLE_MEMBERS_CLIENT_SECRET: "made-up-for-the-mocks-members-secret",
    GOOGLE_API_KEY: "made-up-for-the-mocks-api-key",
    ...Object.fromEntries(
      GOOGLE_ACCOUNT_IDS.map((id) => {
        const { email, refreshToken } = OWN_ACCOUNTS[id];
        return [GOOGLE_ACCOUNTS[id].setting, accountValue(email, refreshToken)];
      }),
    ),
    QSTASH_URL: "https://qstash.mock.test",
    QSTASH_TOKEN: "made-up-for-the-mocks-token",
    QSTASH_CURRENT_SIGNING_KEY: "made-up-for-the-mocks-signing-key",
    QSTASH_NEXT_SIGNING_KEY: "made-up-for-the-mocks-next-key",
    VAPID_PUBLIC_KEY: pushPublicKey(),
    VAPID_PRIVATE_KEY: PUSH_PRIVATE_KEY,
    CHAPTER_CONTACT_EMAIL: env.CHAPTER_CONTACT_EMAIL || "contact@example.test",
    ...(!(env.APP_TEST_PAGES === "1" && env.GITHUB_TEST_URL) && {
      GITHUB_APP_ID: "424242",
      GITHUB_APP_PRIVATE_KEY: githubPrivateKey(),
      GITHUB_APP_REPOSITORY: "example-org/made-up-for-the-mocks",
    }),
    ...(!env.NEON_API_URL && {
      NEON_API_KEY: "made-up-for-the-mocks-neon-key",
      NEON_PROJECT_ID: "made-up-for-the-mocks-project",
    }),
    ...(!keepsFilesElsewhere(env) && {
      R2_ACCOUNT_ID: "made-up-for-the-mocks-account",
      R2_BUCKET: "made-up-files",
      R2_ACCESS_KEY_ID: "made-up-for-the-mocks-r2-key",
      R2_SECRET_ACCESS_KEY: "made-up-for-the-mocks-r2-secret",
    }),
    // Links in email and QStash's calls need HQ's address. The dev site has
    // two, the branch's and each build's own, and people sign in at both.
    BETTER_AUTH_URL:
      env.BETTER_AUTH_URL ||
      (hosts[0] ?? `http://localhost:${env.PORT || "3000"}`),
    ...(hosts.length > 0 && {
      BETTER_AUTH_TRUSTED_ORIGINS: [env.BETTER_AUTH_TRUSTED_ORIGINS, ...hosts]
        .filter(Boolean)
        .join(","),
    }),
  };
}

const ON_THIS_COMPUTER = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Off the dev site, mocks run only on a database on this computer. HQ would
 * take what they make up, such as an email sent or a calendar made, for real in
 * a database that others share.
 */
export function checkDatabase(env: Env): void {
  if (siteOf(env) === "dev") return;
  const address = env.DATABASE_URL ?? "";
  if (
    URL.canParse(address) &&
    ON_THIS_COMPUTER.includes(new URL(address).hostname)
  )
    return;
  throw new Error(
    "APP_MOCKS=1 needs a database on this computer, because what the mocks make up is saved in it. Point DATABASE_URL at one, or take APP_MOCKS out.",
  );
}
