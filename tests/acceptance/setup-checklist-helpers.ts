// Helpers for the setup checklist's specs. Not a test file.
//
// The seeded chapter counts as set up, and that is one row every spec shares.
// While it's gone, every admin's menu has Setup checklist first and their home
// page has the setup box, and finishing gives the seeded executive board more
// permissions for a moment. So a test that unfinishes setup, or that depends on
// it being finished, holds this lock. A spec that unfinishes it is also named
// *.alone.spec.ts and runs apart from all other specs.
import type { TestInfo } from "@playwright/test";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { tag } from "./roster-helpers";

const LOCK = 40_000_101;

/** Takes the lock, on a connection of its own; returns how to let it go. */
export async function holdSetupState(testInfo: TestInfo) {
  // Waiting for the other holders counts against the test's time.
  testInfo.setTimeout(180_000);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [LOCK]);
  return () => client.end();
}

const CHOICES = [
  "treasurerPositionId",
  "presidentPositionId",
  "setupFinishedAt",
];
/** The roles finishing can make in the seeded chapter, which has "Executive board". */
const MADE = [
  "Executive board 2",
  "Announcements",
  "Announcements 2",
  "Treasurer",
  "Treasurer 2",
];

export type Unfinished = {
  /** A position of this test's own, held by nobody, to choose as Treasurer. */
  position: { id: string; name: string };
  restore: () => Promise<void>;
};

/**
 * Puts the seeded chapter back to one step short of finishing: everything but
 * the Treasurer is set up. `restore` puts back what was there and removes
 * whatever finishing made. Call it only while holding the lock.
 */
export async function unfinishSetup(): Promise<Unfinished> {
  const { $client } = getDb();
  const saved = (
    await $client.query(
      "select name, value from chapter_settings where name = any($1)",
      [CHOICES],
    )
  ).rows as { name: string; value: string }[];
  const roleIds = (
    await $client.query("select id from roles where name = any($1)", [MADE])
  ).rows.map((r) => (r as { id: string }).id);
  const board = (
    await $client.query("select id from groups where is_executive_board")
  ).rows[0] as { id: string } | undefined;

  await $client.query("delete from chapter_settings where name = any($1)", [
    CHOICES,
  ]);
  // The default name, so no other spec sees the app's name change.
  const named = await $client.query(
    "insert into chapter_settings (name, value) values ('name', 'Chapter') on conflict (name) do nothing",
  );

  const t = tag();
  const group = (
    await $client.query("insert into groups (name) values ($1) returning id", [
      `Setup ${t}`,
    ])
  ).rows[0] as { id: string };
  const name = `Purser ${t}`;
  const position = (
    await $client.query(
      "insert into positions (group_id, name) values ($1, $2) returning id",
      [group.id, name],
    )
  ).rows[0] as { id: string };

  return {
    position: { id: position.id, name },
    restore: async () => {
      await $client.query("delete from chapter_settings where name = any($1)", [
        CHOICES,
      ]);
      for (const row of saved) {
        await $client.query(
          "insert into chapter_settings (name, value) values ($1, $2)",
          [row.name, row.value],
        );
      }
      if (named.rowCount) {
        await $client.query(
          "delete from chapter_settings where name = 'name' and value = 'Chapter'",
        );
      }
      await $client.query(
        "delete from roles where name = any($1) and not (id = any($2::uuid[]))",
        [MADE, roleIds],
      );
      await $client.query("delete from positions where group_id = $1", [
        group.id,
      ]);
      await $client.query("delete from groups where id = $1", [group.id]);
      const marked = board?.id ?? seedGroups.executiveBoard.id;
      await $client.query(
        "update groups set is_executive_board = false where is_executive_board and id <> $1",
        [marked],
      );
      await $client.query(
        "update groups set is_executive_board = true where id = $1",
        [marked],
      );
    },
  };
}

const POSITIONS = ["treasurerPositionId", "presidentPositionId"] as const;

/**
 * Sets the chapter's Treasurer and President positions for one test (null
 * leaves none chosen) and returns how to put back what was there. Call it only
 * while holding the lock.
 */
export async function setPositions(
  treasurer: string | null,
  president: string | null,
): Promise<() => Promise<void>> {
  const { $client } = getDb();
  const saved = (
    await $client.query(
      "select name, value from chapter_settings where name = any($1)",
      [POSITIONS],
    )
  ).rows as { name: string; value: string }[];
  const write = async (rows: { name: string; value: string | null }[]) => {
    await $client.query("delete from chapter_settings where name = any($1)", [
      POSITIONS,
    ]);
    for (const row of rows) {
      if (row.value === null) continue;
      await $client.query(
        "insert into chapter_settings (name, value) values ($1, $2)",
        [row.name, row.value],
      );
    }
  };
  await write([
    { name: POSITIONS[0], value: treasurer },
    { name: POSITIONS[1], value: president },
  ]);
  return () => write(saved);
}

/** The position saved under this setting, or null. */
export async function savedPosition(
  name: (typeof POSITIONS)[number],
): Promise<string | null> {
  const { rows } = await getDb().$client.query(
    "select value from chapter_settings where name = $1",
    [name],
  );
  return (rows as { value: string }[])[0]?.value ?? null;
}
