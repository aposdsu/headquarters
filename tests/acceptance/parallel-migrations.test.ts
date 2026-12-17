// Acceptance tests for migrations from parallel pull requests: timestamped
// names, a runner that applies every migration a database hasn't run yet, a
// check that names clashing files, and a schema that includes every parallel
// migration. There is no screen, so these are Vitest tests (PGlite). Project
// modules load through load() so a missing module fails only the test that
// needs it.
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const realFolder = join(root, "drizzle");
const SLOW = 120_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Journal = { idx: number; tag: string; when: number }[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Snapshot = any;

const realJournalText = readFileSync(
  join(realFolder, "meta/_journal.json"),
  "utf8",
);
const realJournal: Journal = JSON.parse(realJournalText).entries;
const lastTag = realJournal[realJournal.length - 1].tag;
const base: Snapshot = JSON.parse(
  readFileSync(
    join(realFolder, `meta/${lastTag.slice(0, 4)}_snapshot.json`),
    "utf8",
  ),
);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A copy of the committed drizzle/ folder to add migrations to.
function copyOfDrizzle(): string {
  const dir = mkdtempSync(join(tmpdir(), "migrations-"));
  dirs.push(dir);
  cpSync(realFolder, dir, { recursive: true });
  return dir;
}

function tableSql(name: string): string {
  return `CREATE TABLE "${name}" (\n\t"id" uuid PRIMARY KEY NOT NULL\n);\n`;
}

function tableSnapshot(name: string) {
  return {
    name,
    schema: "",
    columns: {
      id: { name: "id", type: "uuid", primaryKey: true, notNull: true },
    },
    indexes: {},
    foreignKeys: {},
    compositePrimaryKeys: {},
    uniqueConstraints: {},
    policies: {},
    checkConstraints: {},
    isRLSEnabled: false,
  };
}

type Migration = {
  prefix: string; // YYYYMMDDHHMMSS
  name: string;
  sql: string;
  change: (s: Snapshot) => void;
  prevIds?: string[]; // default: main's last snapshot
  id?: string;
};

// Adds a timestamped migration and its snapshot to a folder, the way
// `pnpm db:generate` would: a snapshot whose prevIds name its parents.
function addMigration(
  folder: string,
  m: Migration,
): { file: string; id: string } {
  const snapshot: Snapshot = structuredClone(base);
  m.change(snapshot);
  snapshot.id = m.id ?? randomUUID();
  delete snapshot.prevId;
  snapshot.prevIds = m.prevIds ?? [base.id];
  const file = `${m.prefix}_${m.name}.sql`;
  writeFileSync(join(folder, file), m.sql);
  writeFileSync(
    join(folder, `meta/${m.prefix}_snapshot.json`),
    JSON.stringify(snapshot, null, 2),
  );
  return { file, id: snapshot.id };
}

const createTable = (
  prefix: string,
  table: string,
  extra: Partial<Migration> = {},
): Migration => ({
  prefix,
  name: `add_${table}`,
  sql: tableSql(table),
  change: (s) => {
    s.tables[`public.${table}`] = tableSnapshot(table);
  },
  ...extra,
});

const addMemberColumn = (
  prefix: string,
  type: string,
  name = "nickname",
): Migration => ({
  prefix,
  name: `member_${name}_${type.replace(/\W/g, "")}`,
  sql: `ALTER TABLE "members" ADD COLUMN "${name}" ${type};\n`,
  change: (s) => {
    s.tables["public.members"].columns[name] = {
      name,
      type,
      primaryKey: false,
      notNull: false,
    };
  },
});

async function newDb() {
  const { PGlite } = await load("@electric-sql/pglite");
  const { drizzle } = await load("drizzle-orm/pglite");
  const client = new PGlite();
  return { client, db: drizzle(client) };
}

async function tableExists(
  client: { query: (q: string) => Promise<{ rows: unknown[] }> },
  name: string,
) {
  const r = await client.query(
    `select 1 from information_schema.tables where table_schema = 'public' and table_name = '${name}'`,
  );
  return r.rows.length > 0;
}

async function recordedCount(client: {
  query: (q: string) => Promise<{ rows: { n: number }[] }>;
}) {
  return (
    await client.query(
      `select count(*)::int as n from drizzle.__drizzle_migrations`,
    )
  ).rows[0].n;
}

const ms = (y: number, mo: number, d: number) => Date.UTC(y, mo - 1, d);

describe("Parallel migrations: landing together", () => {
  it(
    "Confirm two migrations generated from the same main, touching different tables, pass the check, leave the journal alone and both apply",
    async () => {
      const { migrationProblems } = await load(
        "@root/scripts/check-migrations.ts",
      );
      const { applyMigrations } = await load("@root/scripts/migrations.ts");
      const folder = copyOfDrizzle();
      const a = addMigration(
        folder,
        createTable("20990101000000", "parallel_a"),
      );
      const b = addMigration(
        folder,
        createTable("20990101000500", "parallel_b"),
      );
      expect(a.id).not.toBe(b.id);

      expect(migrationProblems(folder, realJournal)).toEqual([]);
      expect(readFileSync(join(folder, "meta/_journal.json"), "utf8")).toBe(
        realJournalText,
      );

      const { client, db } = await newDb();
      try {
        const applied: string[] = await applyMigrations(db, folder);
        expect(applied.slice(-2)).toEqual([
          a.file.replace(/\.sql$/, ""),
          b.file.replace(/\.sql$/, ""),
        ]);
        expect(await tableExists(client, "parallel_a")).toBe(true);
        expect(await tableExists(client, "parallel_b")).toBe(true);
      } finally {
        await client.close();
      }
    },
    SLOW,
  );
});

describe("Parallel migrations: applying what hasn't run", () => {
  it(
    "Confirm a database gets every migration it hasn't run, even one dated before the newest it ran, once each, in file order, and records it",
    async () => {
      const { applyMigrations } = await load("@root/scripts/migrations.ts");
      const early = createTable("20260101000000", "ran_late"); // older than the newest journal migration
      const late = createTable("20990101000000", "ran_first");
      const later = createTable("20990201000000", "ran_last");

      const first = copyOfDrizzle();
      const lateFile = addMigration(first, late).file;

      const { client, db } = await newDb();
      try {
        const firstRun: string[] = await applyMigrations(db, first);
        expect(firstRun.length).toBe(realJournal.length + 1);
        expect(firstRun[0]).toBe(realJournal[0].tag);
        expect(firstRun[firstRun.length - 1]).toBe(
          lateFile.replace(/\.sql$/, ""),
        );
        expect(await recordedCount(client)).toBe(realJournal.length + 1);

        // The same database now sees a migration dated before the newest it ran,
        // and one dated after, both written out of order.
        const second = copyOfDrizzle();
        addMigration(second, late);
        const e = addMigration(second, early);
        const l = addMigration(second, later);
        const secondRun: string[] = await applyMigrations(db, second);
        expect(secondRun).toEqual([
          e.file.replace(/\.sql$/, ""),
          l.file.replace(/\.sql$/, ""),
        ]);
        expect(await tableExists(client, "ran_late")).toBe(true);
        expect(await tableExists(client, "ran_last")).toBe(true);
        expect(await recordedCount(client)).toBe(realJournal.length + 3);

        expect(
          await applyMigrations(db, second),
          "a second run applies nothing",
        ).toEqual([]);
        expect(await recordedCount(client)).toBe(realJournal.length + 3);
      } finally {
        await client.close();
      }
    },
    SLOW,
  );

  it(
    "Confirm a database built from main before this change applies nothing again, and then exactly the new migrations, each recorded once",
    async () => {
      const { migrate } = await load("drizzle-orm/pglite/migrator");
      const { applyMigrations, readMigrations } = await load(
        "@root/scripts/migrations.ts",
      );
      const { client, db } = await newDb();
      try {
        // What production and the development database ran: drizzle-orm's own migrator.
        await migrate(db, { migrationsFolder: realFolder });
        expect(await recordedCount(client)).toBe(realJournal.length);

        expect(
          await applyMigrations(db, realFolder),
          "nothing to apply",
        ).toEqual([]);
        expect(await recordedCount(client)).toBe(realJournal.length);

        const folder = copyOfDrizzle();
        const a = addMigration(
          folder,
          createTable("20990101000000", "after_cutover_a"),
        );
        const b = addMigration(
          folder,
          createTable("20990101000500", "after_cutover_b"),
        );
        const applied: string[] = await applyMigrations(db, folder);
        expect(applied).toEqual(
          [a.file, b.file].map((f) => f.replace(/\.sql$/, "")),
        );
        expect(await recordedCount(client)).toBe(realJournal.length + 2);
        expect(readMigrations(folder).length).toBe(realJournal.length + 2);

        const ids = (
          await client.query(
            `select created_at::text as c from drizzle.__drizzle_migrations order by created_at`,
          )
        ).rows.map((r: { c: string }) => Number(r.c));
        expect(new Set(ids).size, "every migration recorded once").toBe(
          ids.length,
        );
        expect(ids.slice(-2)).toEqual([
          ms(2099, 1, 1),
          ms(2099, 1, 1) + 300_000,
        ]);
        expect(await applyMigrations(db, folder)).toEqual([]);
      } finally {
        await client.close();
      }
    },
    SLOW,
  );

  it("Confirm readMigrations lists the journal's migrations first, then the timestamped files by name, with a hash and statements", async () => {
    const { readMigrations } = await load("@root/scripts/migrations.ts");
    const folder = copyOfDrizzle();
    addMigration(folder, createTable("20990301000000", "zz"));
    addMigration(folder, createTable("20990101000000", "aa"));
    const found = readMigrations(folder);
    expect(found.map((m: { tag: string }) => m.tag)).toEqual([
      ...realJournal.map((e) => e.tag),
      "20990101000000_add_aa",
      "20990301000000_add_zz",
    ]);
    expect(found[0].createdAt).toBe(
      (JSON.parse(realJournalText).entries[0] as { when: number }).when,
    );
    expect(found[found.length - 2].createdAt).toBe(ms(2099, 1, 1));
    const sql = readFileSync(join(folder, "20990101000000_add_aa.sql"), "utf8");
    expect(found[found.length - 2].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(found[found.length - 2].statements).toEqual([sql]);
  });
});

describe("Parallel migrations: catching clashes", () => {
  it("Confirm two parallel migrations adding the same column differently fail the check with a message naming both files", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const folder = copyOfDrizzle();
    const a = addMigration(folder, addMemberColumn("20990101000000", "text"));
    const b = addMigration(
      folder,
      addMemberColumn("20990102000000", "integer"),
    );
    const problems: string[] = migrationProblems(folder, realJournal);
    expect(problems.length).toBeGreaterThan(0);
    const message = problems.join("\n");
    expect(message).toContain(a.file);
    expect(message).toContain(b.file);
  });

  it("Confirm two parallel migrations creating the same table fail the check with a message naming both files", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const folder = copyOfDrizzle();
    const a = addMigration(
      folder,
      createTable("20990101000000", "same_table", { name: "first" }),
    );
    const b = addMigration(
      folder,
      createTable("20990102000000", "same_table", { name: "second" }),
    );
    const message = (migrationProblems(folder, realJournal) as string[]).join(
      "\n",
    );
    expect(message).toContain(a.file);
    expect(message).toContain(b.file);
  });

  it("Confirm a migration that builds on another one may change what that one changed", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const folder = copyOfDrizzle();
    const a = addMigration(folder, addMemberColumn("20990101000000", "text"));
    addMigration(folder, {
      ...addMemberColumn("20990102000000", "varchar(40)"),
      prevIds: [a.id],
    });
    expect(migrationProblems(folder, realJournal)).toEqual([]);
  });

  it("Confirm the check also fails a changed journal, a new numbered file, a missing snapshot and a shared timestamp", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );

    // The journal differs from main's.
    let folder = copyOfDrizzle();
    const journal = JSON.parse(realJournalText);
    journal.entries.push({
      idx: journal.entries.length,
      version: "7",
      when: 1,
      tag: "0053_x",
      breakpoints: true,
    });
    writeFileSync(
      join(folder, "meta/_journal.json"),
      JSON.stringify(journal, null, 2),
    );
    expect(
      (migrationProblems(folder, realJournal) as string[]).length,
    ).toBeGreaterThan(0);

    // A .sql file neither in the journal nor timestamped.
    folder = copyOfDrizzle();
    writeFileSync(join(folder, "0053_x.sql"), tableSql("x"));
    expect(
      (migrationProblems(folder, realJournal) as string[]).join("\n"),
    ).toContain("0053_x.sql");

    // A timestamped migration without its snapshot.
    folder = copyOfDrizzle();
    writeFileSync(
      join(folder, "20990101000000_no_snapshot.sql"),
      tableSql("no_snapshot"),
    );
    expect(
      (migrationProblems(folder, realJournal) as string[]).join("\n"),
    ).toContain("20990101000000_no_snapshot.sql");

    // Two migrations with the same timestamp.
    folder = copyOfDrizzle();
    const a = addMigration(
      folder,
      createTable("20990101000000", "same_second_a"),
    );
    const sql = join(folder, "20990101000000_add_same_second_b.sql");
    writeFileSync(sql, tableSql("same_second_b"));
    const problems = (migrationProblems(folder, realJournal) as string[]).join(
      "\n",
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems).toContain(a.file);
  });

  it("Confirm the committed migrations pass the check", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    expect(migrationProblems(realFolder, realJournal)).toEqual([]);
  });
});

describe("Parallel migrations: generating the next one", () => {
  it("Confirm the schema after two parallel migrations contains both changes, and the next migration builds on both", async () => {
    const { schemaState } = await load("@root/scripts/migrations.ts");
    const folder = copyOfDrizzle();

    expect(schemaState(folder).leaves).toEqual([base.id]);

    const a = addMigration(folder, createTable("20990101000000", "state_a"));
    const b = addMigration(folder, createTable("20990101000500", "state_b"));
    const state = schemaState(folder);
    expect(Object.keys(state.state.tables)).toEqual(
      expect.arrayContaining([
        "public.members",
        "public.state_a",
        "public.state_b",
      ]),
    );
    expect([...state.leaves].sort()).toEqual([a.id, b.id].sort());

    // A snapshot is the whole schema after its migration: generating on top of
    // both records them as its parents and holds both of their tables too.
    const onTop = createTable("20990102000000", "state_c", {
      prevIds: state.leaves,
    });
    const c = addMigration(folder, {
      ...onTop,
      change: (s) => {
        for (const t of ["state_a", "state_b", "state_c"])
          s.tables[`public.${t}`] = tableSnapshot(t);
      },
    });
    const next = schemaState(folder);
    expect(next.leaves).toEqual([c.id]);
    expect(Object.keys(next.state.tables)).toEqual(
      expect.arrayContaining([
        "public.state_a",
        "public.state_b",
        "public.state_c",
      ]),
    );
  });

  it("Confirm schemaState throws naming both files when parallel migrations change the same column", async () => {
    const { schemaState } = await load("@root/scripts/migrations.ts");
    const folder = copyOfDrizzle();
    const a = addMigration(folder, addMemberColumn("20990101000000", "text"));
    const b = addMigration(
      folder,
      addMemberColumn("20990102000000", "integer"),
    );
    let message = "";
    try {
      schemaState(folder);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message, "schemaState throws").not.toBe("");
    expect(message).toContain(a.file);
    expect(message).toContain(b.file);
  });

  it("Confirm pnpm db:generate runs the wrapper that stamps names with a timestamp and keeps the journal unchanged", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(String(pkg.scripts["db:generate"])).toContain(
      "scripts/generate-migration.ts",
    );
    expect(existsSync(join(root, "scripts/generate-migration.ts"))).toBe(true);
    expect(String(pkg.scripts["db:check"])).toContain(
      "scripts/check-migrations.ts",
    );
  });
});

describe("Parallel migrations: documentation", () => {
  const describesNewScheme = (text: string, where: string) => {
    expect(text, `${where} names the timestamped files`).toMatch(
      /YYYYMMDDHHMMSS|timestamp/i,
    );
    expect(text, `${where} says migrations apply when not yet run`).toMatch(
      /not yet run/i,
    );
    expect(text, `${where} no longer talks about renumbering`).not.toMatch(
      /renumber/i,
    );
    expect(
      text,
      `${where} no longer talks about dating before main's newest`,
    ).not.toMatch(/dated before main'?s newest/i);
  };

  it("Confirm tests/README.md's migration rules describe the timestamped scheme", () => {
    const text = readFileSync(join(root, "tests/README.md"), "utf8");
    describesNewScheme(text, "tests/README.md");
  });

  it("Confirm the header of scripts/check-migrations.ts describes the timestamped scheme", () => {
    const text = readFileSync(
      join(root, "scripts/check-migrations.ts"),
      "utf8",
    );
    const header = text
      .split("\n")
      .slice(
        0,
        text
          .split("\n")
          .findIndex((l) => !l.startsWith("//") && l.trim() !== ""),
      )
      .join("\n");
    describesNewScheme(header, "the header of scripts/check-migrations.ts");
  });
});
