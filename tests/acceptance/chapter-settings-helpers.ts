// The lock for chapter settings rows that specs share. Not a test file.
//
// Every spec runs in parallel against one database, and the chapter has one
// Google Workspace domain, name and color. A test that needs them to stay put
// holds the "shared" lock (any number at once); a test that changes or clears
// the domain, or saves Settings › Chapter › General, holds the "exclusive" one.
import type { TestInfo } from "@playwright/test";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";

const LOCK = 40_000_120;

/** Takes the lock, on a connection of its own; returns how to let it go. */
export async function holdChapterSettings(
  testInfo: TestInfo,
  mode: "shared" | "exclusive",
) {
  // Waiting for the other holders counts against the test's time.
  testInfo.setTimeout(180_000);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(
    mode === "shared"
      ? "select pg_advisory_lock_shared($1)"
      : "select pg_advisory_lock($1)",
    [LOCK],
  );
  return () => client.end();
}

// Every row that saving Settings › Chapter › General writes.
const SAVED_BY_GENERAL = [
  "name",
  "appName",
  "timeZone",
  "color",
  "workspaceDomain",
  "progressSoFar",
  "contactEmail",
];

// Every row that saving Settings › Chapter › Events writes, the waiting list's
// included. It writes them all at once, whichever one a test changed.
const SAVED_BY_EVENTS = [
  "chairsCanEditEvents",
  "cancelAfterStart",
  "closeNeedsApproval",
  "chairCredit",
  "closeTaskTo",
  "waitlistAskFirst",
  "waitlistHoldHours",
  "wakingHoursStart",
  "wakingHoursEnd",
];

/** Remembers these rows; returns how to put them back. */
export async function keepRows(names: string[]) {
  const { $client } = getDb();
  const { rows } = await $client.query(
    "select name, value from chapter_settings where name = any($1)",
    [names],
  );
  // Never removes a row that was there, even for a moment: other specs read
  // the time zone and name all the time.
  return async () => {
    const kept = rows as { name: string; value: string }[];
    await $client.query(
      "delete from chapter_settings where name = any($1) and not (name = any($2))",
      [names, kept.map((row) => row.name)],
    );
    for (const row of kept) {
      await $client.query(
        "insert into chapter_settings (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value",
        [row.name, row.value],
      );
    }
  };
}

export const keepGeneralSettings = () => keepRows(SAVED_BY_GENERAL);

export const keepEventsSettings = () => keepRows(SAVED_BY_EVENTS);
