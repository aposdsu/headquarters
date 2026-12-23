import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings, googleConnections } from "../db/schema.ts";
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
  status: "connected" | "broken";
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
    status: row.brokenAt ? "broken" : "connected",
    connectedAt: row.connectedAt,
    connectedBy: row.connectedBy,
    brokenAt: row.brokenAt,
  };
}

/**
 * The account's refresh token, and the stored (encrypted) form that names
 * this connection, or null if it isn't connected, is broken, or is connected
 * as another address than the chapter's setting: once the address changes,
 * nothing more is done as the old account.
 */
export async function readRefreshToken(
  db: Database,
  account: GoogleAccount,
  env: Env = process.env,
): Promise<{ refreshToken: string; stored: string } | null> {
  const [row] = await db
    .select({
      email: googleConnections.email,
      refreshToken: googleConnections.refreshToken,
      brokenAt: googleConnections.brokenAt,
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
  return {
    refreshToken: decrypt(row.refreshToken, key(env)),
    stored: row.refreshToken,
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
 * readRefreshToken) for want of a permission. True the first time since it was
 * connected.
 */
export async function noteGoogleRefused(
  db: Database,
  account: GoogleAccount,
  stored: string,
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
  return noted.length > 0;
}

function key(env: Env): Buffer {
  const value = env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  const bytes = value ? Buffer.from(value, "base64") : Buffer.alloc(0);
  if (bytes.length !== 32) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY must be 32 random bytes in base64. Make one with `openssl rand -base64 32` and set it in Vercel's environment variables.",
    );
  }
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
