// Helpers for the Google connection screen specs. Not a test
// file.
//
// HQ has exactly two Google accounts, so the connection state is shared by
// every test, and the admins' warning shows on every admin page. Each test
// therefore takes a database lock (one of these tests at a time, across
// workers and both widths), starts from "nothing connected, nothing waiting",
// and puts that back when it ends. Google is the fake in
// fake-google-server.ts, which also answers HQ's internal OAuth client
// ("e2e-internal-client").
//
// SHARED STATE: while a test has an account broken, every admin's pages show
// the warning banner, so a spec that connects or breaks an account is named
// *.alone.spec.ts and runs apart from all other specs.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  googleConnections,
  outbox,
} from "../../server/db/schema.ts";
import { googleURL } from "../support/ports";
import { expect, test as base } from "../support/test";
import { click } from "./shell-helpers";

export type Account = "sending" | "calendar";

export const ADDRESS: Record<Account, string> = {
  sending: "notifications@example.test",
  calendar: "calendar@example.test",
};
/** The seeded admin's name, as "Connected <date> by <name>" shows it. */
export const ADMIN_NAME = "Riley Nguyen";
export const SCREEN = "/settings/chapter/google";
export const FAKE = googleURL;
export const INTERNAL_CLIENT_ID = "e2e-internal-client";
/** The app servers' own token key, from playwright.config.ts. */
export const SERVER_KEY = "ZTJlLW9ubHktMzItYnl0ZXMta2V5LWZvci10ZXN0cyE=";
/** A key the app servers don't have: a token saved with it can't be read. */
export const OTHER_KEY = Buffer.alloc(32, 9).toString("base64");
export const UNREADABLE =
  "HQ's saved sign-in to this account doesn't work anymore.";

/** When Google ended the access in the broken-state tests: Mar 14, 9:20 AM in the chapter's zone. */
export const BROKEN_AT = new Date("2026-03-14T16:20:00Z");
export const BROKEN_TEXT = "Google ended HQ's access on Mar 14 at 9:20 AM.";

/** What the outbox writes to last_error for a row waiting on this account (server/google/client.ts). */
export const waitingError = (account: Account) =>
  `HQ's ${account} Google account needs connecting.`;

/** The chapter settings that say which address each account must be (the code never names them). */
const ADDRESS_SETTING = { sending: "sendingEmail", calendar: "calendarEmail" };
// The files account's address is only taken out and put back: a test that
// needs one sets it.
const ADDRESS_SETTINGS = [...Object.values(ADDRESS_SETTING), "filesEmail"];

/**
 * Puts the sending and calendar addresses in the chapter's settings, or (false)
 * none. The files account is left with no address either way.
 */
export async function setAddresses(on: boolean) {
  const db = getDb();
  await db
    .delete(chapterSettings)
    .where(inArray(chapterSettings.name, ADDRESS_SETTINGS));
  if (on)
    await db.insert(chapterSettings).values(
      (Object.keys(ADDRESS_SETTING) as Account[]).map((account) => ({
        name: ADDRESS_SETTING[account],
        value: ADDRESS[account],
      })),
    );
}

/**
 * The advisory-lock number the Google connection tests share. A test that only
 * needs the accounts left as they are takes it as a reader.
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
  await db.delete(googleConnections);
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
      let before: { name: string; value: string }[] = [];
      try {
        await lock.query("select pg_advisory_lock($1)", [GOOGLE_LOCK]);
        // What the chapter had set, to put back afterwards.
        before = await getDb()
          .select()
          .from(chapterSettings)
          .where(inArray(chapterSettings.name, ADDRESS_SETTINGS));
        await reset();
        await setAddresses(true);
        await use();
      } finally {
        await reset().catch(() => undefined);
        await setAddresses(false).catch(() => undefined);
        if (before.length)
          await getDb()
            .insert(chapterSettings)
            .values(before)
            .catch(() => undefined);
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

/**
 * Saves a connection as signing in would, its token encrypted with `key`: the
 * app's own unless a test wants one it can't read.
 */
export async function saveConnection(
  account: Account | "files",
  email: string,
  key = SERVER_KEY,
) {
  const { saveGoogleConnection } =
    await import("../../server/google/tokens.ts");
  await saveGoogleConnection(
    getDb(),
    { account, email, refreshToken: `refresh-${email}`, scopes: [] },
    { GOOGLE_TOKEN_ENCRYPTION_KEY: key },
  );
}

/** The account connected as its address, working or ended by Google. */
export async function seedConnection(account: Account, broken: boolean) {
  await saveConnection(account, ADDRESS[account]);
  if (broken)
    await getDb()
      .update(googleConnections)
      .set({ brokenAt: BROKEN_AT })
      .where(eq(googleConnections.account, account));
}

export async function savedConnection(account: Account) {
  const [row] = await getDb()
    .select()
    .from(googleConnections)
    .where(eq(googleConnections.account, account));
  return row ?? null;
}

/** The screen's button for the account: rows are Sending account, then Calendar account. */
export function accountButton(
  page: Page,
  account: Account,
  name: "Continue with Google" | "Reconnect",
) {
  const buttons = page.getByRole("button", { name });
  // A row without the button leaves the other's as the only one.
  return account === "sending" ? buttons.first() : buttons.last();
}

/** Google's (fake) sign-in screen: signs in as `address` and allows. Returns the request's query. */
export async function signInOnGoogle(page: Page, address: string) {
  await page.waitForURL(new RegExp(`localhost:\\d+/o/oauth2/v2/auth`));
  await page.getByLabel("Google account").fill(address);
  await click(page.getByRole("button", { name: "Allow" }));
}

/** What the fake Google saw asked for by the account that signed in. */
export async function authRequests(
  address: string,
): Promise<URLSearchParams[]> {
  const queries: string[] = await (
    await fetch(
      `${FAKE}/__fake/auth-requests?address=${encodeURIComponent(address)}`,
    )
  ).json();
  return queries.map((q) => new URLSearchParams(q));
}
