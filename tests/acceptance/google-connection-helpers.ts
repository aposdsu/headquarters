// Helpers for the specs about HQ's own Google accounts. Not a test file.
//
// The servers have all three accounts in their settings, and what Google has
// said about them is shared by every test, as is the admins' warning, which
// shows on every admin page. Each test therefore takes a database lock (one of
// these tests at a time, across workers and both widths), starts from "all
// three working, nothing waiting", and puts that back when it ends.
//
// SHARED STATE: while a test has an account broken, every admin's pages show
// the warning banner, so a spec that connects or breaks an account is named
// *.alone.spec.ts and runs apart from all other specs.
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { googleAccess, outbox } from "../../server/db/schema.ts";
import { SERVER_ACCOUNTS, setAccess } from "../support/google-accounts";
import { googleURL } from "../support/ports";
import { expect, test as base } from "../support/test";

export type Account = "sending" | "calendar";
const ALL = ["sending", "calendar", "files"] as const;

export const ADDRESS = SERVER_ACCOUNTS;
export const FAKE = googleURL;

/** When Google ended the access in the broken-state tests: Mar 14, 9:20 AM in the chapter's zone. */
export const BROKEN_AT = new Date("2026-03-14T16:20:00Z");
export const BROKEN_TEXT =
  "Google ended the app's access on Mar 14 at 9:20 AM.";

/** What the outbox writes to last_error for a row waiting on this account (server/google/client.ts). */
export const waitingError = (account: Account | "files") =>
  `The app's ${account} Google account needs connecting.`;

/**
 * The advisory-lock number the tests of HQ's Google accounts share. A test that
 * only needs the accounts left as they are takes it as a reader.
 */
export const GOOGLE_LOCK = 40_000_040;

/**
 * Deletes the invitations held for a coming day, which only tests make: the
 * admins' warning counts them, on every admin page.
 */
export const clearHeldInvitations = () =>
  getDb().$client.query(
    "delete from invitations where sent_at > now() and expires_at > sent_at",
  );

async function reset() {
  const db = getDb();
  await clearHeldInvitations();
  await db.delete(googleAccess);
  for (const account of ALL) await setAccess(db, account);
  await db.delete(outbox).where(like(outbox.key, "gconn-%"));
  // HQ counts every undone row held for an account, and a spec that ran the
  // outbox earlier, with no account connected, leaves its rows held. They stay
  // queued, only no longer marked, so a test counts just the work it made.
  await db
    .update(outbox)
    .set({ lastError: null })
    .where(
      and(
        isNull(outbox.doneAt),
        inArray(outbox.lastError, [
          waitingError("sending"),
          waitingError("calendar"),
          waitingError("files"),
        ]),
      ),
    );
}

export const test = base.extend<{ hqGoogle: void }>({
  hqGoogle: [
    async ({}, use) => {
      if (!process.env.DATABASE_URL) {
        if (process.env.CI) throw new Error("CI must set DATABASE_URL");
        base.skip(true, "Needs DATABASE_URL (a seeded Postgres).");
      }
      const lock = await getDb().$client.connect();
      try {
        await lock.query("select pg_advisory_lock($1)", [GOOGLE_LOCK]);
        await reset();
        await use();
      } finally {
        await reset().catch(() => undefined);
        await lock.query("select pg_advisory_unlock($1)", [GOOGLE_LOCK]);
        lock.release();
      }
    },
    // Up to 20 tests (10 per width) queue for the lock, so waiting counts as
    // set-up time.
    { auto: true, timeout: 600_000 },
  ],
});

export { expect };

/** `n` pending pieces of work held back because this account needs connecting. */
export async function queueWaiting(account: Account, n: number) {
  for (let i = 0; i < n; i++)
    await getDb()
      .insert(outbox)
      .values({
        key: `gconn-${account}-${randomUUID()}`,
        kind: "gconn-work",
        payload: {},
        lastError: waitingError(account),
      });
}

/** Work that must not be counted: already sent, or not held back by Google. */
export async function queueNotCounted(account: Account) {
  await getDb()
    .insert(outbox)
    .values([
      {
        key: `gconn-done-${randomUUID()}`,
        kind: "gconn-work",
        payload: {},
        lastError: waitingError(account),
        doneAt: new Date(),
      },
      {
        key: `gconn-other-${randomUUID()}`,
        kind: "gconn-work",
        payload: {},
        lastError: "Gmail answered 500.",
      },
      { key: `gconn-fresh-${randomUUID()}`, kind: "gconn-work", payload: {} },
    ]);
}

/** The account working, or with its access ended by Google. */
export async function seedConnection(
  account: Account | "files",
  broken: boolean,
) {
  await setAccess(getDb(), account, broken ? { brokenAt: BROKEN_AT } : {});
}

/** What HQ has noted about the account's access, or null. */
export async function savedAccess(account: Account | "files") {
  const [row] = await getDb()
    .select()
    .from(googleAccess)
    .where(eq(googleAccess.account, account));
  return row ?? null;
}
