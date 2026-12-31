// Acceptance tests for the migration that splits "hidden" from "counts as busy"
// for a member's Google calendars (#1036). Vitest + PGlite.
//
// The migration is found by what it does, not by its number: the one file in
// drizzle/ whose SQL inserts into not_busy_calendars from hidden_calendars.
// createTestDb() has already run every migration, so these tests empty
// not_busy_calendars, put a chapter's old hidden_calendars rows back, run that
// migration's INSERT statements (split on the statement-breakpoint comment) and
// read what is left.
//
// It must: put every calendar in hidden_calendars into not_busy_calendars for
// the same member, so a calendar someone turned off before stays hidden and
// not counted as busy; leave every other calendar out (it counts, by default);
// and leave hidden_calendars as it was.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function load(specifier: string): Promise<Any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

const migrations = path.join(import.meta.dirname, "../../drizzle");

function theCarryOver() {
  const found = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      statements: readFileSync(path.join(migrations, file), "utf8")
        .split("--> statement-breakpoint")
        .map((part) => part.trim())
        .filter(Boolean),
    }))
    .map(({ file, statements }) => ({
      file,
      statements: statements.filter(
        (sql) =>
          /insert\s+into\s+"?not_busy_calendars"?/i.test(sql) &&
          /hidden_calendars/i.test(sql),
      ),
    }))
    .filter((f) => f.statements.length > 0);
  expect(
    found.map((f) => f.file),
    "exactly one migration copies hidden_calendars into not_busy_calendars",
  ).toHaveLength(1);
  return found[0]!.statements;
}

describe("Calendars turned off before the split", () => {
  it("Confirm every calendar in hidden_calendars is also in not_busy_calendars afterwards, and no other calendar is", async () => {
    const statements = theCarryOver();
    const { createTestDb } = await load("tests/support/db.ts");
    const t: { client: Any; close: () => Promise<void> } = await createTestDb();
    open.push(t);
    const { client } = t;
    const member = async (n: number) =>
      (
        await client.query(
          "insert into members (first_name, last_name, email) values ('Ada', $1, $2) returning id",
          [`Lee${n}`, `ada${n}@example.test`],
        )
      ).rows[0].id as string;
    const [ada, bo] = [await member(1), await member(2)];

    await client.exec("delete from not_busy_calendars");
    await client.exec("delete from hidden_calendars");
    const hide = (memberId: string, calendarId: string) =>
      client.query(
        "insert into hidden_calendars (member_id, calendar_id) values ($1, $2)",
        [memberId, calendarId],
      );
    await hide(ada, "classes@group.calendar.google.com");
    await hide(ada, "holidays@group.calendar.google.com");
    await hide(bo, "classes@group.calendar.google.com");

    for (const statement of statements) await client.exec(statement);

    const pairs = async (table: string) =>
      (
        await client.query(
          `select member_id, calendar_id from ${table} order by member_id, calendar_id`,
        )
      ).rows.map(
        (r: Any) => `${r.member_id} ${r.calendar_id}`,
      ) as string[];
    const hidden = await pairs("hidden_calendars");
    expect(hidden).toHaveLength(3);
    expect(await pairs("not_busy_calendars")).toEqual(hidden);
  });
});
