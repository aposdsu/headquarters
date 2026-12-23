import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  googleConnections,
  rateLimits,
} from "../db/schema.ts";
import { createErrorClient } from "../errors.ts";
import { logLine } from "../log.ts";
import { STOPPED_KEY } from "../rate-limit.ts";
import { ADDRESS_SETTING, sameAddress } from "./connect.ts";

// Refresh tokens for HQ's own Google accounts, encrypted with a key from the
// environment. Never logged: errors here name
// the account, never the token.

export const GOOGLE_ACCOUNT_IDS = ["sending", "calendar", "files"] as const;
export type GoogleAccount = (typeof GOOGLE_ACCOUNT_IDS)[number];

export const isGoogleAccount = (value: unknown): value is GoogleAccount =>
  (GOOGLE_ACCOUNT_IDS as readonly unknown[]).includes(value);

type Env = Record<string, string | undefined>;

export type GoogleConnection = {
  account: GoogleAccount;
  email: string;
  scopes: string[];
  /**
   * "broken": Google revoked it, or its saved token can't be read.
   * "not-working": the key its token is saved with is missing or malformed, so
   * no account can be used or connected.
   */
  status: "connected" | "broken" | "not-working";
  connectedAt: Date;
  /** The admin who signed in as the account, or null if unknown or deleted. */
  connectedBy: string | null;
  brokenAt: Date | null;
};

/**
 * Saves an account's refresh token after an admin connects it. Connecting a
 * broken account again is how it's reconnected.
 */
export async function saveGoogleConnection(
  db: Database,
  connection: {
    account: GoogleAccount;
    email: string;
    refreshToken: string;
    scopes: string[];
    connectedBy?: string | null;
  },
  env: Env = process.env,
): Promise<void> {
  const values = {
    account: connection.account,
    email: connection.email,
    scopes: connection.scopes,
    refreshToken: encrypt(connection.refreshToken, key(env)),
    connectedAt: now(),
    connectedBy: connection.connectedBy ?? null,
    brokenAt: null,
    refusedAt: null,
  };
  await db
    .insert(googleConnections)
    .values(values)
    .onConflictDoUpdate({ target: googleConnections.account, set: values });
}

export async function getGoogleConnection(
  db: Database,
  account: GoogleAccount,
  env: Env = process.env,
): Promise<GoogleConnection | null> {
  const [row] = await db
    .select()
    .from(googleConnections)
    .where(eq(googleConnections.account, account));
  if (!row) return null;
  return {
    account,
    email: row.email,
    scopes: row.scopes,
    status: !googleKeyWorks(env)
      ? "not-working"
      : row.brokenAt || !canReadToken(row.refreshToken, env)
        ? "broken"
        : "connected",
    connectedAt: row.connectedAt,
    connectedBy: row.connectedBy,
    brokenAt: row.brokenAt,
  };
}

/**
 * The account's refresh token, and the stored (encrypted) form that names
 * this connection, or null if it isn't connected, is broken, can't be read, or
 * is connected as another address than the chapter's setting: once the address
 * changes, nothing more is done as the old account.
 */
export async function readRefreshToken(
  db: Database,
  account: GoogleAccount,
  env: Env = process.env,
): Promise<{ refreshToken: string; stored: string; refused: boolean } | null> {
  const [row] = await db
    .select({
      email: googleConnections.email,
      refreshToken: googleConnections.refreshToken,
      brokenAt: googleConnections.brokenAt,
      refusedAt: googleConnections.refusedAt,
      address: chapterSettings.value,
    })
    .from(googleConnections)
    .leftJoin(
      chapterSettings,
      eq(chapterSettings.name, ADDRESS_SETTING[account]),
    )
    .where(eq(googleConnections.account, account));
  if (!row || row.brokenAt) return null;
  if (row.address && !sameAddress(row.email, row.address)) return null;
  if (!googleKeyWorks(env)) {
    reportOnce(env, KEY_NEEDED);
    return null;
  }
  const refreshToken = tryDecrypt(row.refreshToken, env);
  if (refreshToken === null) {
    reportOnce(
      env,
      `The saved token of HQ's ${account} Google account can't be read with GOOGLE_TOKEN_ENCRYPTION_KEY: the key was changed, or the token is damaged. Put the old key back, or connect the account again.`,
    );
    return null;
  }
  return {
    refreshToken,
    stored: row.refreshToken,
    refused: row.refusedAt !== null,
  };
}

/**
 * Records that Google revoked the token `stored` (from readRefreshToken). If
 * an admin has reconnected since, the new connection is left alone.
 */
export async function markGoogleConnectionBroken(
  db: Database,
  account: GoogleAccount,
  stored: string,
): Promise<void> {
  await db
    .update(googleConnections)
    .set({ brokenAt: now() })
    .where(
      and(
        eq(googleConnections.account, account),
        eq(googleConnections.refreshToken, stored),
      ),
    );
}

/**
 * Records that Google refused a call on the connection `stored` (from
 * readRefreshToken) for want of a permission, or refused the sign-in itself.
 * True the first time since it was connected or last worked.
 */
export async function noteGoogleRefused(
  db: Database,
  account: GoogleAccount,
  stored: string,
  isSignIn = false,
): Promise<boolean> {
  const noted = await db
    .update(googleConnections)
    .set({ refusedAt: now() })
    .where(
      and(
        eq(googleConnections.account, account),
        eq(googleConnections.refreshToken, stored),
        isNull(googleConnections.refusedAt),
      ),
    )
    .returning({ account: googleConnections.account });
  // Which of the two it was. A call that works answers a refused sign-in, but
  // says nothing of a permission that other calls need, so once one of those
  // was refused, that's what counts.
  if (!isSignIn) {
    await db.delete(rateLimits).where(eq(rateLimits.key, signInKey(account)));
  } else if (noted.length > 0) {
    await db
      .insert(rateLimits)
      .values({
        id: crypto.randomUUID(),
        key: signInKey(account),
        count: 1,
        lastRequest: now().getTime(),
      })
      .onConflictDoNothing();
  }
  return noted.length > 0;
}

const signInKey = (account: GoogleAccount) =>
  `${STOPPED_KEY}${account}:sign-in`;

/** Google took a call on this connection, so a sign-in it refused works again. */
export async function clearSignInRefused(
  db: Database,
  account: GoogleAccount,
  stored: string,
): Promise<void> {
  const refused = await db
    .delete(rateLimits)
    .where(eq(rateLimits.key, signInKey(account)))
    .returning({ id: rateLimits.id });
  if (refused.length === 0) return;
  await db
    .update(googleConnections)
    .set({ refusedAt: null })
    .where(
      and(
        eq(googleConnections.account, account),
        eq(googleConnections.refreshToken, stored),
      ),
    );
}

// Whether a token can be read is worked out each time and never stored, so
// putting the right key back brings every account back, and a server started
// with a wrong one disconnects none for good.

/** Whether the key the tokens are saved with is there and well formed. Without it no account can be used or connected. */
export const googleKeyWorks = (env: Env = process.env): boolean =>
  keyBytes(env).length === 32;

/** Whether a stored token can be read with the key HQ has now. */
export const canReadToken = (stored: string, env: Env = process.env) =>
  tryDecrypt(stored, env) !== null;

function tryDecrypt(stored: string, env: Env): string | null {
  const bytes = key(env);
  try {
    return decrypt(stored, bytes);
  } catch {
    // Made with another key, or damaged. Nothing else can fail here.
    return null;
  }
}

// What each server has said already, by the environment it runs with.
const logged = new WeakMap<Env, Set<string>>();

/** Logs and reports a message once for each running server, since every piece of work finds the same. */
function reportOnce(env: Env, message: string) {
  const said = logged.get(env) ?? new Set();
  logged.set(env, said);
  if (said.has(message)) return;
  said.add(message);
  logLine(message);
  createErrorClient(process.env).captureException(new Error(message));
}

const KEY_NEEDED =
  "GOOGLE_TOKEN_ENCRYPTION_KEY is missing, or isn't 32 bytes in base64. Put back the one HQ had in Vercel's environment variables. Without it, make one with `openssl rand -base64 32` and connect HQ's Google accounts again.";

const keyBytes = (env: Env) =>
  Buffer.from(env.GOOGLE_TOKEN_ENCRYPTION_KEY ?? "", "base64");

function key(env: Env): Buffer {
  const bytes = keyBytes(env);
  if (bytes.length !== 32) throw new Error(KEY_NEEDED);
  return bytes;
}

// AES-256-GCM, stored as "v1.<iv>.<tag>.<ciphertext>" in base64url, so a
// later key or format can sit beside this one.
function encrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((b) =>
    b.toString("base64url"),
  );
  return ["v1", ...parts].join(".");
}

function decrypt(stored: string, key: Buffer): string {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== "v1") throw new Error("Unknown Google token format.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
