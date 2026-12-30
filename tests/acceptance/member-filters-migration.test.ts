// Acceptance tests for the migration that moves each officer's saved filters
// out of officer_table_views.filters into saved_filters rows and drops that
// column. Vitest + PGlite.
//
// The migration is found by what it does, not by its number: the one file in
// drizzle/ that drops officer_table_views' filters column. createTestDb() has
// already run every migration, so these tests put the old column back, fill it
// the way the old code did, run that migration's statements (split on the
// statement-breakpoint comment) and read what is left.
//
// It must, before dropping the column, copy every entry { name, filter } of
// each officer's filters into a saved_filters row (member_id, name, filter),
// skip an entry with no name, an empty name or no filter object, keep the first
// when one officer has two names that are the same ignoring case, and never
// fail on filters that aren't the list the old code wrote.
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

/** The statements of the one migration that drops officer_table_views.filters. */
function theMigration() {
  const drops = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      sql: readFileSync(path.join(migrations, file), "utf8"),
    }))
    .filter(({ sql }) =>
      /alter\s+table\s+"?officer_table_views"?\s+drop\s+column\s+(if\s+exists\s+)?"?filters"?/i.test(
        sql,
      ),
    );
  expect(
    drops.map((d) => d.file),
    "exactly one migration drops officer_table_views.filters",
  ).toHaveLength(1);
  return {
    file: drops[0]!.file,
    sql: drops[0]!.sql,
    statements: drops[0]!.sql
      .split("--> statement-breakpoint")
      .map((part) => part.trim())
      .filter(Boolean),
  };
}

async function database() {
  const { createTestDb } = await load("tests/support/db.ts");
  const t: { db: Any; client: Any; close: () => Promise<void> } =
    await createTestDb();
  open.push(t);
  return t;
}

const columnsOf = async (client: Any, table: string) =>
  (
    (
      await client.query(
        "select column_name from information_schema.columns where table_name = $1",
        [table],
      )
    ).rows as { column_name: string }[]
  ).map((r) => r.column_name);

describe("the migration that moves saved filters into saved_filters", () => {
  it("Confirm the officer table's views no longer have a filters column once every migration has run, in the database and in the schema", async () => {
    const t = await database();
    expect(await columnsOf(t.client, "officer_table_views")).not.toContain(
      "filters",
    );
    expect(await columnsOf(t.client, "officer_table_views")).toEqual(
      expect.arrayContaining(["member_id", "columns", "rows_per_page"]),
    );
    const { getTableColumns } = await import("drizzle-orm");
    const s = await load("server/db/schema.ts");
    expect(Object.keys(getTableColumns(s.officerTableViews)).sort()).toEqual([
      "columns",
      "memberId",
      "rowsPerPage",
      "widths",
    ]);
  });

  it("Confirm it copies each officer's saved filters into their own saved_filters rows with the filter intact, skips entries with no name, an empty name or no filter object, keeps the first of two names that differ only in case, never fails on filters that aren't a list, and then drops the column", async () => {
    const t = await database();
    const { client } = t;

    // The column the old code wrote to.
    await client.exec(
      "ALTER TABLE officer_table_views ADD COLUMN filters jsonb NOT NULL DEFAULT '[]'",
    );

    let n = 0;
    const officer = async () => {
      n += 1;
      const { rows } = await client.query(
        "insert into members (first_name, last_name, email) values ('Test', $1, $2) returning id",
        [`Person${n}`, `person${n}@example.test`],
      );
      return rows[0].id as string;
    };
    const view = (
      memberId: string,
      filters: unknown,
      columns: unknown = null,
      rowsPerPage: string | null = null,
    ) =>
      client.query(
        "insert into officer_table_views (member_id, columns, rows_per_page, filters) values ($1, $2::jsonb, $3, $4::jsonb)",
        [
          memberId,
          columns === null ? null : JSON.stringify(columns),
          rowsPerPage,
          JSON.stringify(filters),
        ],
      );

    // What the officer table builds, and an older, thinner shape with an extra
    // key: the copy must not "fix" either.
    const juniors = {
      status: ["status-id"],
      position: [],
      pnmClass: ["Fall 2026"],
      signedIn: "30",
      bounces: false,
      twoStepOff: true,
      rows: [{ column: "email", condition: "contains", value: 'é "quoted"' }],
    };
    const alumni = { status: ["x"], rows: [], legacy: true };
    const other = { bounces: true };
    const duplicate = { status: ["not this one"] };

    const a = await officer();
    await view(
      a,
      [
        { name: "Juniors", filter: juniors },
        { name: "JUNIORS", filter: duplicate },
        { name: "Alumni", filter: alumni },
        { filter: other },
        { name: "", filter: other },
        { name: null, filter: other },
        { name: "No filter" },
        { name: "Filter is text", filter: "status" },
        { name: "Filter is null", filter: null },
        null,
        7,
        "text",
      ],
      ["email", "phone"],
      "100",
    );
    const b = await officer();
    // Another officer may use the same name; the second spelling is the one
    // that comes later, so the first stays.
    await view(
      b,
      [
        { name: "Juniors", filter: other },
        { name: "zeta", filter: other },
        { name: "Zeta", filter: duplicate },
        { name: "ZETA", filter: duplicate },
      ],
      null,
      "25",
    );
    const none = await officer();
    await view(none, []);
    // Filters that aren't the list the old code wrote.
    const strange = [];
    for (const filters of [
      {},
      { name: "Juniors", filter: other },
      "text",
      7,
      null,
    ]) {
      const id = await officer();
      strange.push(id);
      await view(id, filters);
    }
    const noView = await officer();

    const migration = theMigration();
    for (const statement of migration.statements) {
      await client.exec(statement);
    }

    expect(await columnsOf(client, "officer_table_views")).not.toContain(
      "filters",
    );
    const { rows } = await client.query(
      "select member_id, name, filter, created_at from saved_filters order by member_id, lower(name)",
    );
    const by = (id: string) =>
      rows.filter((r: Any) => r.member_id === id) as {
        name: string;
        filter: unknown;
        created_at: Date | null;
      }[];
    expect(by(a).map((r) => [r.name, r.filter])).toEqual([
      ["Alumni", alumni],
      ["Juniors", juniors],
    ]);
    expect(by(b).map((r) => [r.name, r.filter])).toEqual([
      ["Juniors", other],
      ["zeta", other],
    ]);
    for (const id of [none, noView, ...strange]) expect(by(id)).toEqual([]);
    expect(rows).toHaveLength(4);
    for (const r of rows)
      expect(r.created_at, `${r.name}'s created_at`).toBeTruthy();

    // The officers' other choices on the table stay as they were.
    const views = await client.query(
      "select member_id, columns, rows_per_page from officer_table_views where member_id = any($1)",
      [[a, b, none]],
    );
    const viewOf = (id: string) =>
      views.rows.find((r: Any) => r.member_id === id);
    expect(viewOf(a)).toMatchObject({
      columns: ["email", "phone"],
      rows_per_page: "100",
    });
    expect(viewOf(b)).toMatchObject({ columns: null, rows_per_page: "25" });
    expect(viewOf(none)).toBeTruthy();
    expect(views.rows).toHaveLength(3);
  }, 90_000);
});
