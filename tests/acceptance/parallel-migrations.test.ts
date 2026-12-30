// Acceptance tests for migrations from parallel pull requests: timestamped
// names, a runner that applies every migration a database hasn't run yet, a
// check that names clashing files, and a schema that includes every parallel
// migration. There is no screen, so these are Vitest tests (PGlite). Project
// modules load through load() so a missing module fails only the test that
// needs it. The commands themselves (db:generate, db:check, db:migrate) run in
// scratch folders, never against the committed drizzle/ or a real database.
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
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

const timestamped = /^\d{14}_.+\.sql$/;
const tagOf = (file: string) => file.replace(/\.sql$/, "");

// The timestamped migrations committed so far, in file order.
const committed = readdirSync(realFolder)
  .filter((f) => timestamped.test(f))
  .sort();

function scratch(prefix = "migrations-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

// A copy of drizzle/ with only the numbered migrations, to add to. Leaving out
// the timestamped ones keeps the counts and names below true as more land.
function copyOfDrizzle(): string {
  const dir = scratch();
  cpSync(realFolder, dir, { recursive: true });
  for (const file of committed) {
    rmSync(join(dir, file));
    rmSync(join(dir, `meta/${file.slice(0, 14)}_snapshot.json`));
  }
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

        // The committed folder adds only what came after the numbered ones.
        expect(await applyMigrations(db, realFolder)).toEqual(
          committed.map(tagOf),
        );
        expect(await recordedCount(client)).toBe(
          realJournal.length + committed.length,
        );

        const folder = scratch();
        cpSync(realFolder, folder, { recursive: true });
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
        const total = realJournal.length + committed.length + 2;
        expect(await recordedCount(client)).toBe(total);
        expect(readMigrations(folder).length).toBe(total);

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

  it("Confirm one parallel migration dropping a column another one changes fails the check with a message naming both files", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const folder = copyOfDrizzle();
    const a = addMigration(folder, {
      prefix: "20990101000000",
      name: "drop_last_name",
      sql: `ALTER TABLE "members" DROP COLUMN "last_name";\n`,
      change: (s) => {
        delete s.tables["public.members"].columns.last_name;
      },
    });
    const b = addMigration(folder, {
      prefix: "20990102000000",
      name: "last_name_optional",
      sql: `ALTER TABLE "members" ALTER COLUMN "last_name" DROP NOT NULL;\n`,
      change: (s) => {
        s.tables["public.members"].columns.last_name.notNull = false;
      },
    });
    const message = (migrationProblems(folder, realJournal) as string[]).join(
      "\n",
    );
    expect(message).toContain(a.file);
    expect(message).toContain(b.file);
  });

  it("Confirm parallel migrations adding different columns to one table pass the check", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const folder = copyOfDrizzle();
    addMigration(
      folder,
      addMemberColumn("20990101000000", "text", "nickname_a"),
    );
    addMigration(
      folder,
      addMemberColumn("20990102000000", "text", "nickname_b"),
    );
    expect(migrationProblems(folder, realJournal)).toEqual([]);
  });

  it("Confirm two parallel migrations may each add a column to a table an earlier timestamped migration created", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const folder = copyOfDrizzle();
    const made = addMigration(folder, createTable("20990101000000", "shared"));
    for (const [prefix, column] of [
      ["20990102000000", "first_column"],
      ["20990103000000", "second_column"],
    ])
      addMigration(folder, {
        prefix,
        name: `add_${column}`,
        sql: `ALTER TABLE "shared" ADD COLUMN "${column}" text;\n`,
        prevIds: [made.id],
        change: (s) => {
          s.tables["public.shared"] = tableSnapshot("shared");
          s.tables["public.shared"].columns[column] = {
            name: column,
            type: "text",
            primaryKey: false,
            notNull: false,
          };
        },
      });
    expect(migrationProblems(folder, realJournal)).toEqual([]);
  });

  it("Confirm dropping a column or table that a parallel migration indexes or references fails the check, naming both files", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    const problemsWith = (folder: string) =>
      (migrationProblems(folder, realJournal) as string[]).join("\n");

    let folder = copyOfDrizzle();
    const drop = addMigration(folder, {
      prefix: "20990101000000",
      name: "drop_last_name",
      sql: `ALTER TABLE "members" DROP COLUMN "last_name";\n`,
      change: (s) => {
        delete s.tables["public.members"].columns.last_name;
      },
    });
    const index = addMigration(folder, {
      prefix: "20990102000000",
      name: "index_last_name",
      sql: `CREATE INDEX "members_last_name_probe" ON "members" ("last_name");\n`,
      change: (s) => {
        s.tables["public.members"].indexes.members_last_name_probe = {
          name: "members_last_name_probe",
          columns: [{ expression: "last_name", isExpression: false }],
          isUnique: false,
        };
      },
    });
    expect(problemsWith(folder)).toContain(drop.file);
    expect(problemsWith(folder)).toContain(index.file);

    folder = copyOfDrizzle();
    const made = addMigration(folder, createTable("20990101000000", "parent"));
    // A new table whose key points at the one the other migration drops.
    const child = addMigration(folder, {
      ...createTable("20990102000000", "child", { prevIds: [made.id] }),
      change: (s) => {
        s.tables["public.parent"] = tableSnapshot("parent");
        s.tables["public.child"] = {
          ...tableSnapshot("child"),
          foreignKeys: {
            child_parent_fk: {
              name: "child_parent_fk",
              tableFrom: "child",
              tableTo: "parent",
              columnsFrom: ["id"],
              columnsTo: ["id"],
            },
          },
        };
      },
    });
    const gone = addMigration(folder, {
      prefix: "20990103000000",
      name: "drop_parent",
      sql: `DROP TABLE "parent" CASCADE;\n`,
      prevIds: [made.id],
      change: () => {},
    });
    expect(problemsWith(folder)).toContain(child.file);
    expect(problemsWith(folder)).toContain(gone.file);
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

  it("Confirm the merge queue's CI run checks the migrations of the merged result, and the required check depends on it", () => {
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")
      .replace(/\r\n/g, "\n")
      .replace(/^\s*#.*\n/gm, "");
    const job = (name: string) =>
      ci.split(`\n  ${name}:\n`)[1]?.split(/\n {2}[\w-]+:\n/)[0] ?? "";

    expect(ci).toMatch(/^ {2}merge_group:/m);
    const quick = job("quick");
    const step = quick
      .split(/\n {6}- /)
      .find((s) => s.includes('pnpm db:check "$BASE"'));
    expect(step, "a step of the quick job runs the check").toBeDefined();
    expect(step, "the step has no condition").not.toMatch(/^\s*if:/m);
    const condition = quick.match(/^ {4}if:.*$/m)?.[0] ?? "";
    expect(condition, "the job runs for both events").not.toContain(
      "event_name",
    );
    // The list may be on one line or run over several.
    expect(job("ci").match(/^ {4}needs:\s*(\[[^\]]*\]|.*)/m)?.[1]).toMatch(
      /\bquick\b/,
    );

    // What's checked is what the run checked out, the merged result, against
    // the branch it lands on: the commit it was merged onto for a pull request,
    // and that branch's tip in the merge queue (main's if the event names no
    // branch), so a change behind another in the queue is compared with
    // everything that hasn't landed and not only with the one before it.
    const checkout = quick
      .split(/\n {6}- /)
      .find((s) => s.includes("actions/checkout"));
    expect(checkout, "the job checks out the run's own commit").not.toMatch(
      /^\s*ref:/m,
    );
    expect(step).toContain("BASE: ${{ needs.changes.outputs.base }}");
    const changes = job("changes");
    expect(changes).toMatch(/pull_request\) base=\$\(git rev-parse HEAD\^1\)/);
    const diff = changes
      .split(/\n {6}- /)
      .find((s) => s.includes("merge_group)"));
    expect(diff, "a step of the changes job picks the base").toBeDefined();
    expect(diff).toMatch(
      /^ *merge_group\) base=\$\(git ls-remote origin "\$\{MERGE_BRANCH:-refs\/heads\/main\}" \| cut -f1\) ;;$/m,
    );
    // The branch asked for is the one the queue is merging into, and nothing
    // sets it to anything else on the way.
    expect(diff).toMatch(
      /^ {10}MERGE_BRANCH: \$\{\{ github\.event\.merge_group\.base_ref \}\}$/m,
    );
    expect(diff?.match(/\bMERGE_BRANCH\s*[:=](?!-)/g)).toHaveLength(1);
  });

  it("Confirm the merge queue also checks the migrations against the change ahead, a pull request only against main, and either check failing fails the step", () => {
    const main = "a".repeat(40);
    const ahead = "b".repeat(40);

    // In the queue, behind another change.
    const behind = runCheckStep(main, ahead);
    expect(behind.status, behind.output).toBe(0);
    expect(behind.checked.sort()).toEqual([main, ahead]);
    // The checkout is shallow, so each commit is fetched to compare with.
    expect(behind.fetched).toEqual(expect.arrayContaining([main, ahead]));

    // A pull request has no change ahead, and the first in the queue has main.
    for (const none of ["", main]) {
      const alone = runCheckStep(main, none);
      expect(alone.status, alone.output).toBe(0);
      expect([...new Set(alone.checked)]).toEqual([main]);
    }

    for (const bad of [main, ahead]) {
      const failed = runCheckStep(main, ahead, bad);
      expect(failed.status, `a failed check against ${bad[0]}`).not.toBe(0);
    }
  });

  it("Confirm the committed migrations pass the check", async () => {
    const { migrationProblems } = await load(
      "@root/scripts/check-migrations.ts",
    );
    expect(migrationProblems(realFolder, realJournal)).toEqual([]);
  });
});

// Git's own bash on Windows, where a plain `bash` can be another system's.
function bashPath() {
  if (process.platform !== "win32") return "bash";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  return resolve(git.stdout.trim(), "../../../bin/bash.exe");
}

// Runs the script of the workflow's migration check as GitHub would, with main's
// tip and the change ahead in the queue ("" outside it), and with git and pnpm
// stood in for, to see which commits it fetches and checks against.
function runCheckStep(main: string, ahead: string, failsAgainst = "none") {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/^\s*#.*\n/gm, "");
  const step = ci
    .split(/\n {6}- /)
    .find((s) => s.includes('pnpm db:check "$BASE"'));
  expect(step, "a step runs the check").toBeDefined();
  const values: Record<string, string> = {
    "needs.changes.outputs.base": main,
    "github.event.merge_group.base_sha": ahead,
  };
  const env: Record<string, string> = {};
  for (const [, name, expression] of step!.matchAll(
    /^ {10}(\w+): \$\{\{ *([\w.]+) *\}\}$/gm,
  ))
    env[name] = values[expression] ?? "";
  // The block under `run: |`, up to the first line indented less than it.
  const script = step!.match(/^ {8}run: \|\n((?: {10}.*(?:\n|$)|\n)+)/m)?.[1];
  expect(script, "the step runs a script").toBeDefined();
  const stubs = [
    'git() { echo "git $*"; }',
    'pnpm() { echo "pnpm $*"; [ "$2" != "$FAILS_AGAINST" ]; }',
  ];
  const result = spawnSync(
    bashPath(),
    ["-e", "-c", [...stubs, script!.replace(/^ {10}/gm, "")].join("\n")],
    {
      encoding: "utf8",
      env: { ...process.env, ...env, FAILS_AGAINST: failsAgainst },
    },
  );
  const lines = (result.stdout ?? "").split("\n");
  return {
    status: result.status,
    output: (result.stdout ?? "") + (result.stderr ?? ""),
    checked: lines.flatMap((l) => l.match(/^pnpm db:check (\S*)$/)?.[1] ?? []),
    fetched: lines
      .filter((l) => l.startsWith("git fetch "))
      .flatMap((l) => l.split(" ")),
  };
}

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
});

// A scratch git repository holding what db:generate and db:check read, so the
// real commands run on real branches that are really merged.
function repository() {
  const dir = scratch("migrations-repo-");
  for (const path of [
    "drizzle",
    "server",
    "lib",
    "scripts",
    "drizzle.config.ts",
    "package.json",
    "tsconfig.json",
  ])
    cpSync(join(root, path), join(dir, path), { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  const modules = join(dir, "node_modules");
  symlinkSync(join(root, "node_modules"), modules, "junction");

  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd: dir, encoding: "utf8", stdio: "pipe" },
    );
  const env = { ...process.env };
  delete env.VERCEL_ENV;
  // Runs a package.json script the way `pnpm <script>` would.
  const run = (script: string, ...args: string[]) => {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const [command, ...rest] = String(pkg.scripts[script]).split(" ");
    expect(command, `${script} runs with node`).toBe("node");
    const result = spawnSync(process.execPath, [...rest, ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const sqlFiles = () =>
    readdirSync(join(dir, "drizzle"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
  const generate = (name: string) => {
    const before = new Set(sqlFiles());
    const result = run("db:generate", "--name", name);
    expect(result.status, result.output).toBe(0);
    return sqlFiles().filter((f) => !before.has(f));
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-qm", message);
  };
  const schema = join(dir, "server/db/schema.ts");
  const editSchema = (edit: (text: string) => string) => {
    const text = readFileSync(schema, "utf8");
    const next = edit(text);
    expect(next, "the schema edit applies").not.toBe(text);
    writeFileSync(schema, next);
  };
  const addTableAtEnd = (name: string, variable: string) =>
    editSchema(
      (t) =>
        `${t}\nexport const ${variable} = pgTable("${name}", { id: uuid("id").primaryKey() });\n`,
    );

  git("init", "-q", "-b", "main");
  commit("main");

  // A pull request's branch: cut from main, one schema change, one migration.
  const branch = (name: string, change: () => void) => {
    git("checkout", "-q", "-b", name, "main");
    change();
    const written = generate(name);
    expect(written, `${name} writes one migration`).toHaveLength(1);
    expect(written[0]).toMatch(timestamped);
    const changed = git("status", "--porcelain", "-uall")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3));
    expect(
      changed.sort(),
      "only the schema, the new migration and its snapshot change",
    ).toEqual(
      [
        "server/db/schema.ts",
        `drizzle/${written[0]}`,
        `drizzle/meta/${written[0].slice(0, 14)}_snapshot.json`,
      ].sort(),
    );
    commit(name);
    return written[0];
  };
  // What the merge queue builds: main with each queued branch merged in turn.
  // Throws if git finds a conflict.
  const queue = (...branches: string[]) => {
    git("checkout", "-q", "-b", "queued", "main");
    for (const name of branches) git("merge", "-q", "--no-edit", name);
  };
  // Unlinks the shared node_modules before the scratch folder is removed.
  const close = () => unlinkSync(modules);
  return {
    dir,
    branch,
    queue,
    generate,
    run,
    editSchema,
    addTableAtEnd,
    git,
    commit,
    close,
  };
}

// Adds a table above everything else in the schema, so that two branches that
// each add a table don't edit the same lines.
const tableAfterImports = (name: string, variable: string) => (text: string) =>
  text.replace(
    /\nexport const /,
    `\nexport const ${variable} = pgTable("${name}", { id: uuid("id").primaryKey() });\n\nexport const `,
  );

describe("Parallel migrations: the real commands on real branches", () => {
  it(
    "Confirm two branches from one main that each run pnpm db:generate merge without a conflict, pass pnpm db:check, and the next generate diffs against both",
    async () => {
      const repo = repository();
      try {
        const a = repo.branch("branch_a", () =>
          repo.addTableAtEnd("queued_table", "queuedTable"),
        );
        const b = repo.branch("branch_b", () =>
          repo.editSchema((t) =>
            t.replace(
              /(export const members = pgTable\(\s*"members",\s*\{\r?\n)/,
              `$1    queuedColumn: text("queued_column"),\n`,
            ),
          ),
        );
        expect(a.slice(0, 14)).not.toBe(b.slice(0, 14));

        repo.queue("branch_a", "branch_b");
        const check = repo.run("db:check", "main");
        expect(check.status, check.output).toBe(0);

        expect(
          repo.generate("nothing_left"),
          "both changes are already covered",
        ).toEqual([]);

        repo.addTableAtEnd("after_queue_table", "afterQueueTable");
        const [c] = repo.generate("after_queue");
        const sql = readFileSync(join(repo.dir, "drizzle", c), "utf8");
        expect(sql).toContain("after_queue_table");
        expect(sql, "only the newest change").not.toMatch(
          /queued_table|queued_column/,
        );
        const after = repo.run("db:check", "main");
        expect(after.status, after.output).toBe(0);

        const { applyMigrations } = await load("@root/scripts/migrations.ts");
        const { client, db } = await newDb();
        try {
          await applyMigrations(db, join(repo.dir, "drizzle"));
          expect(await tableExists(client, "queued_table")).toBe(true);
          expect(await tableExists(client, "after_queue_table")).toBe(true);
          await client.query("select queued_column from members");
        } finally {
          await client.close();
        }
      } finally {
        repo.close();
      }
    },
    SLOW,
  );

  it(
    "Confirm pnpm db:check fails on the merged result of two branches that create the same table, naming both files",
    () => {
      const repo = repository();
      try {
        const a = repo.branch("branch_a", () =>
          repo.addTableAtEnd("clash_table", "clashAtEnd"),
        );
        const b = repo.branch("branch_b", () =>
          repo.editSchema(tableAfterImports("clash_table", "clashAtTop")),
        );
        repo.queue("branch_a", "branch_b");
        const check = repo.run("db:check", "main");
        expect(check.status, check.output).not.toBe(0);
        expect(check.output).toContain(a);
        expect(check.output).toContain(b);
      } finally {
        repo.close();
      }
    },
    SLOW,
  );

  it(
    "Confirm pnpm db:check fails a branch that renames, edits or deletes a migration already on main, and passes one that's only behind main",
    () => {
      const repo = repository();
      try {
        const file = (name: string) => join(repo.dir, "drizzle", name);
        const snapshot = (name: string) =>
          file(`meta/${name.slice(0, 14)}_snapshot.json`);
        repo.addTableAtEnd("landed_table", "landedTable");
        const [landed] = repo.generate("landed");
        repo.commit("a migration lands");

        const rename = () => {
          const moved = "20990101000000_landed_again.sql";
          renameSync(file(landed), file(moved));
          renameSync(snapshot(landed), snapshot(moved));
        };
        const edit = (name: string) => () =>
          appendFileSync(file(name), "\n-- changed\n");
        const remove = () => {
          rmSync(file(landed));
          rmSync(snapshot(landed));
        };
        const numbered = `${realJournal[0].tag}.sql`;
        for (const [branch, change, touched] of [
          ["renamed", rename, landed],
          ["edited", edit(landed), landed],
          ["edited_numbered", edit(numbered), numbered],
          ["deleted", remove, landed],
        ] as const) {
          repo.git("checkout", "-q", "-b", branch, "main");
          change();
          repo.commit(branch);
          const check = repo.run("db:check", "main");
          expect(check.status, `${branch}: ${check.output}`).not.toBe(0);
          expect(check.output, branch).toContain(touched);
        }

        repo.git("checkout", "-q", "-b", "behind", "main");
        repo.git("checkout", "-q", "main");
        repo.addTableAtEnd("newer_table", "newerTable");
        repo.generate("newer");
        repo.commit("main moves on");
        repo.git("checkout", "-q", "behind");
        const check = repo.run("db:check", "main");
        expect(check.status, check.output).toBe(0);
      } finally {
        repo.close();
      }
    },
    SLOW,
  );

  // Runs scripts/migrate.ts itself. Only its Postgres driver is swapped, for a
  // PGlite database kept in a folder so it lasts from one run to the next.
  it(
    "Confirm pnpm db:migrate applies what the database hasn't run, older-dated too, once each in file order, and records it",
    async () => {
      const { PGlite } = await load("@electric-sql/pglite");
      const { drizzle } = await load("drizzle-orm/pglite");
      const { migrate } = await load("drizzle-orm/pglite/migrator");
      const dir = scratch("migrate-command-");
      const data = join(dir, "data");
      const folder = join(dir, "drizzle");
      cpSync(copyOfDrizzle(), folder, { recursive: true });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const open = async (use: (client: any) => Promise<unknown>) => {
        const client = new PGlite(data);
        try {
          await use(client);
        } finally {
          await client.close();
        }
      };
      // As main left it: every numbered migration, run by drizzle-orm.
      await open((client) =>
        migrate(drizzle(client), { migrationsFolder: folder }),
      );

      const url = (file: string) => pathToFileURL(join(dir, file)).href;
      writeFileSync(
        join(dir, "pg.mjs"),
        `export class Client {
  async connect() {}
  async query(q) { return globalThis.database.query(q); }
  async end() { await globalThis.database.close(); }
}
export class Pool {}
export default { Client, Pool };
`,
      );
      writeFileSync(
        join(dir, "node-postgres.mjs"),
        `import { PGlite } from "${import.meta.resolve("@electric-sql/pglite")}";
import { drizzle as pglite } from "${import.meta.resolve("drizzle-orm/pglite")}";
export function drizzle({ schema }) {
  globalThis.database = new PGlite(process.env.TEST_DATABASE_FOLDER);
  return pglite({ client: globalThis.database, schema });
}
`,
      );
      writeFileSync(
        join(dir, "hooks.mjs"),
        `import { registerHooks } from "node:module";
const swapped = {
  pg: "${url("pg.mjs")}",
  "drizzle-orm/node-postgres": "${url("node-postgres.mjs")}",
};
registerHooks({
  resolve: (specifier, context, next) =>
    specifier in swapped
      ? { url: swapped[specifier], shortCircuit: true }
      : next(specifier, context),
});
`,
      );

      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      expect(String(pkg.scripts["db:migrate"])).toContain("scripts/migrate.ts");
      const dbMigrate = () => {
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          DATABASE_URL: "postgres://unused@127.0.0.1:1/unused",
          TEST_DATABASE_FOLDER: data,
        };
        delete env.DATABASE_URL_UNPOOLED;
        delete env.RESET_PREVIEW_DATABASE;
        const result = spawnSync(
          process.execPath,
          [
            "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
            "--import",
            url("hooks.mjs"),
            join(root, "scripts/migrate.ts"),
          ],
          { cwd: dir, env, encoding: "utf8" },
        );
        expect(result.status, result.stdout + result.stderr).toBe(0);
      };
      // What the database has recorded, in the order it applied them.
      const recorded = async () => {
        let hashes: string[] = [];
        await open(async (client) => {
          hashes = (
            await client.query(
              "select hash from drizzle.__drizzle_migrations order by id",
            )
          ).rows.map((r: { hash: string }) => r.hash);
        });
        return hashes;
      };
      const hashOf = (file: string) =>
        createHash("sha256")
          .update(readFileSync(join(folder, file)))
          .digest("hex");
      const before = await recorded();
      expect(before).toHaveLength(realJournal.length);

      const first = addMigration(
        folder,
        createTable("20990101000000", "command_first"),
      );
      dbMigrate();
      expect(await recorded()).toEqual([...before, hashOf(first.file)]);

      // Written newest first, one dated before what the database already ran.
      const later = addMigration(
        folder,
        createTable("20990201000000", "command_later"),
      );
      const older = addMigration(
        folder,
        createTable("20260101000000", "command_older"),
      );
      const all = [
        ...before,
        hashOf(first.file),
        hashOf(older.file),
        hashOf(later.file),
      ];
      dbMigrate();
      expect(await recorded()).toEqual(all);
      dbMigrate();
      expect(await recorded(), "a second run applies nothing").toEqual(all);

      await open(async (client) => {
        for (const t of ["command_first", "command_older", "command_later"])
          expect(await tableExists(client, t)).toBe(true);
      });
    },
    SLOW,
  );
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

describe("Parallel migrations: nothing lines migration pull requests up", () => {
  it("Confirm no agent instruction still numbers migrations or renumbers them, and landing no longer queues them one at a time", () => {
    const agency = JSON.parse(readFileSync(join(root, "agency.json"), "utf8"));
    expect(agency.migrations, "agency.json lines nothing up").toBeUndefined();

    const instructions = execFileSync("git", ["ls-files", "*.md"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
    const stale: string[] = [];
    for (const file of instructions) {
      const text = readFileSync(join(root, file), "utf8");
      // Decision records tell how things were; they aren't instructions.
      if (/^- \*\*Status:\*\*/m.test(text)) continue;
      for (const [i, line] of text.split("\n").entries())
        if (
          /migration numbers? (are|is) (given|taken|assigned)|next migration number|renumber(ing)? (the|your|its|a|their) migration|renumber after/i.test(
            line,
          )
        )
          stale.push(`${file}:${i + 1}: ${line.trim()}`);
    }
    expect(stale).toEqual([]);
  });
});

describe("Parallel migrations: behind another change in the queue", () => {
  it(
    "Confirm editing or deleting a migration the change ahead adds fails the check against that change, though not against main, and leaving it alone passes",
    async () => {
      const repo = repository();
      try {
        const file = repo.branch("ahead", () =>
          repo.addTableAtEnd("ahead_table", "aheadTable"),
        );
        const path = join(repo.dir, "drizzle", file);
        const snapshot = join(
          repo.dir,
          `drizzle/meta/${file.slice(0, 14)}_snapshot.json`,
        );
        const behind = (name: string, change: () => void) => {
          repo.git("checkout", "-q", "-b", name, "ahead");
          change();
          repo.commit(name);
        };

        for (const [name, change] of [
          ["edits", () => appendFileSync(path, "\n-- edited behind\n")],
          [
            "deletes",
            () => {
              rmSync(path);
              rmSync(snapshot);
            },
          ],
        ] as const) {
          behind(name, change);
          const check = repo.run("db:check", "ahead");
          expect(check.status, check.output).not.toBe(0);
          expect(check.output).toContain(file);
          // Not on main yet, so only the change ahead shows it.
          const againstMain = repo.run("db:check", "main");
          expect(againstMain.status, againstMain.output).toBe(0);
        }

        behind("leaves", () => {
          repo.addTableAtEnd("behind_table", "behindTable");
          repo.generate("behind");
        });
        for (const ref of ["ahead", "main"]) {
          const check = repo.run("db:check", ref);
          expect(check.status, check.output).toBe(0);
        }
      } finally {
        repo.close();
      }
    },
    SLOW,
  );
});
