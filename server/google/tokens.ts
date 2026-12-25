import { and, eq, isNull } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { googleAccess } from "../db/schema.ts";
import { clearStopped } from "../stopped.ts";
import { googleAccount, type GoogleAccount } from "./accounts.ts";

// The access HQ's own Google accounts have now. The token is in the
// environment (accounts.ts); what Google has said about it is kept in the
// database under its hash. So a new token starts afresh, and a server still
// running with the old one says nothing about the new.

type Env = Record<string, string | undefined>;

export type GoogleConnection = {
  account: GoogleAccount;
  email: string;
  /** "broken": Google ended its access. */
  status: "connected" | "broken";
  brokenAt: Date | null;
};

const noteFor = (account: GoogleAccount, tokenHash: string) =>
  and(eq(googleAccess.account, account), eq(googleAccess.tokenHash, tokenHash));

/** What Google has said about the account's token, or null before its first use. */
export async function accessNote(
  db: Database,
  account: GoogleAccount,
  tokenHash: string,
): Promise<{ brokenAt: Date | null; refusedAt: Date | null } | null> {
  const [note] = await db
    .select({
      brokenAt: googleAccess.brokenAt,
      refusedAt: googleAccess.refusedAt,
    })
    .from(googleAccess)
    .where(noteFor(account, tokenHash));
  return note ?? null;
}

/** The account as it's set, or null when it isn't. */
export async function getGoogleConnection(
  db: Database,
  account: GoogleAccount,
  env: Env = process.env,
): Promise<GoogleConnection | null> {
  const set = googleAccount(account, env);
  if (!set) return null;
  const brokenAt =
    (await accessNote(db, account, set.tokenHash))?.brokenAt ?? null;
  return {
    account,
    email: set.email,
    status: brokenAt ? "broken" : "connected",
    brokenAt,
  };
}

/**
 * The account's refresh token to use now, and the hash that names it, or null
 * if it isn't set or Google ended it. `isNew` until Google has answered it once
 * (noteAnswered): what stopped the account before says nothing about it.
 */
export async function readRefreshToken(
  db: Database,
  account: GoogleAccount,
  env: Env = process.env,
): Promise<{
  refreshToken: string;
  stored: string;
  isNew: boolean;
} | null> {
  const set = googleAccount(account, env);
  if (!set) return null;
  const { refreshToken, tokenHash } = set;
  const note = await accessNote(db, account, tokenHash);
  if (note?.brokenAt) return null;
  return { refreshToken, stored: tokenHash, isNew: !note };
}

/**
 * Records that Google has answered the token `stored` (from readRefreshToken).
 * The first time forgets what stopped the account before: that was the token
 * before this one. Not before Google answers, or one it was never asked about
 * would read as working.
 */
export async function noteAnswered(
  db: Database,
  account: GoogleAccount,
  stored: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const first = await tx
      .insert(googleAccess)
      .values({ account, tokenHash: stored })
      .onConflictDoNothing()
      .returning({ account: googleAccess.account });
    if (first.length > 0) {
      await clearStopped(tx, account, { by: "connecting" });
    }
  });
}

/** Records that Google ended the access of the token `stored` (from readRefreshToken). */
export async function markGoogleConnectionBroken(
  db: Database,
  account: GoogleAccount,
  stored: string,
): Promise<void> {
  const brokenAt = now();
  await db
    .insert(googleAccess)
    .values({ account, tokenHash: stored, brokenAt })
    .onConflictDoUpdate({
      target: [googleAccess.account, googleAccess.tokenHash],
      set: { brokenAt },
    });
}

/**
 * Records that Google refused a call with the token `stored` (from
 * readRefreshToken) for want of a permission. True the first time.
 */
export async function noteGoogleRefused(
  db: Database,
  account: GoogleAccount,
  stored: string,
): Promise<boolean> {
  const noted = await db
    .update(googleAccess)
    .set({ refusedAt: now() })
    .where(and(noteFor(account, stored), isNull(googleAccess.refusedAt)))
    .returning({ account: googleAccess.account });
  return noted.length > 0;
}
