// Acceptance tests for the one-time command that replaces the advisor's email
// address in older audit log entries with the word "withheld"
// (`pnpm withhold-advisor-email` is a dry run, `--go-ahead` changes). It has no
// screen, so these are Vitest integration tests plus spawns of the script.
//
// The interface these tests build to:
//
//   server/audit-withhold.ts
//     withholdAdvisorEmail(db, { goAhead }) resolves to
//       { addresses, entries, columns, changed }
//       addresses  how many distinct addresses it looks for, any letter case
//       entries    how many entries hold one
//       columns    by database column name (actor_name, summary, record_id,
//                  record_name, field, before, after), how many entries would
//                  change there; only columns with some
//       changed    entries rewritten (0 on a dry run)
//     The addresses come from the database, never from input: the
//     chapter_settings row "advisorEmail", and the address in older
//     "system.advisor-email" entries whose summary is exactly
//     "Changed the advisor's email address to <address>".
//   scripts/withhold-advisor-email.ts, run as the "withhold-advisor-email"
//     script in package.json. It needs DATABASE_URL and takes no argument but
//     --go-ahead, and prints counts only.
//
// Every address here is made up, on a domain reserved for examples.
//
// The function's tests use PGlite. The script connects to a server, so the runs
// that reach a database need a real Postgres and are skipped where none
// answers, except in CI.
//
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { asc, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

const root = path.join(import.meta.dirname, "../..");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

// The advisor's address now, and one an older entry says it was before. The "+"
// and the dots stand for themselves, never for "any character".
const NOW = "advisor.person@example.org";
const BEFORE = "former+chapter@example.net";
const OTHER = "someone.else@example.org";
const ACTION = "audit-log.withhold-advisor-email";
const CHANGED_TO = "Changed the advisor's email address to ";

const open: { close: () => Promise<void> }[] = [];
let savedSwitches: string | undefined;

beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

type Fields = Partial<{
  actorKind: "system-admin" | "developer" | null;
  actorName: string;
  action: string;
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
  field: string;
  before: string;
  after: string;
  withheld: boolean;
  requestId: string;
  requestHash: string;
}>;

/** An entry's text columns, by the names the database schema gives them. */
type Replaced = Partial<
  Record<
    | "actorName"
    | "summary"
    | "recordId"
    | "recordName"
    | "field"
    | "before"
    | "after",
    string
  >
>;

/** Older entries: those that hold an address, with what each should become. */
const HOLDING: { entry: Fields; becomes: Replaced }[] = [
  {
    // From before the log stopped keeping addresses.
    entry: {
      actorKind: null,
      action: "system.advisor-email",
      summary: CHANGED_TO + BEFORE,
    },
    becomes: { summary: CHANGED_TO + "withheld" },
  },
  {
    entry: {
      action: "system.advisor-email",
      summary: CHANGED_TO + "Advisor.Person@Example.ORG",
      requestId: "quokka-request",
      requestHash: "quokka-hash",
    },
    becomes: { summary: CHANGED_TO + "withheld" },
  },
  {
    entry: {
      actorKind: "developer",
      field: "Email address",
      before: BEFORE,
      after: NOW.toUpperCase(),
    },
    becomes: { before: "withheld", after: "withheld" },
  },
  {
    entry: { recordId: NOW, recordName: `Advisor (${NOW})` },
    becomes: { recordId: "withheld", recordName: "Advisor (withheld)" },
  },
  {
    entry: { actorKind: "system-admin", actorName: NOW },
    becomes: { actorName: "withheld" },
  },
  {
    // Ends of sentences, quotes and brackets, and a longer address beside the
    // exact one.
    entry: {
      summary: `Quokka backup sent to ${NOW}. Copied "${NOW}", (${BEFORE}), <${NOW}>, [${BEFORE}]: '${NOW}' not senior.${NOW} but ${NOW}`,
    },
    becomes: {
      summary: `Quokka backup sent to withheld. Copied "withheld", (withheld), <withheld>, [withheld]: 'withheld' not senior.${NOW} but withheld`,
    },
  },
  {
    entry: { field: `Email for ${NOW}`, before: `${BEFORE}, ${NOW}` },
    becomes: { field: "Email for withheld", before: "withheld, withheld" },
  },
];

const HOLDING_COLUMNS = {
  actor_name: 1,
  summary: 3,
  record_id: 1,
  record_name: 1,
  field: 1,
  before: 2,
  after: 1,
};

/** Older entries that must come through as they are. */
const LEFT_ALONE: Fields[] = [
  // Longer addresses that only contain one of the two.
  {
    summary: [
      `senior.${NOW}`,
      `x+${NOW}`,
      `a_${NOW}`,
      `the-${NOW}`,
      `k${NOW}`,
      `${NOW}.test`,
      `${NOW}-old.example`,
      `${NOW}anization.example`,
      `not${BEFORE}`,
      `${BEFORE}.invalid`,
    ].join(" "),
  },
  // Not the address: its dot is a different character here.
  { summary: "Sent the list to advisorXperson@example.org" },
  // Someone else's address, including in the same words under another action,
  // which says nothing about who the advisor was.
  { summary: `Sent the list to ${OTHER}` },
  { action: "groups.rename", summary: CHANGED_TO + OTHER },
  // What the log writes now.
  {
    action: "system.advisor-email",
    summary: "Changed the advisor's email address",
    field: "Email address",
    withheld: true,
  },
  {
    action: "system.advisor-email",
    summary: "Cleared the advisor's email address",
  },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

async function seed(db: Db, entries: Fields[], advisor: string | null = NOW) {
  const s = await load("server/db/schema.ts");
  if (advisor) {
    await db
      .insert(s.chapterSettings)
      .values({ name: "advisorEmail", value: advisor });
  }
  const ids: string[] = [];
  for (const [n, entry] of entries.entries()) {
    const [row] = await db
      .insert(s.auditLog)
      .values({
        at: new Date(Date.UTC(2026, 9, 1, 12, n)),
        actorKind: "system-admin",
        action: "system.alert-settings",
        verb: "changed",
        summary: "Saved the storage alert",
        recordType: "alert-settings",
        recordId: "advisorEmail",
        recordName: "The advisor",
        ...entry,
      })
      .returning({ id: s.auditLog.id });
    ids.push(row.id);
  }
  return ids;
}

/** Every entry as saved, every column, oldest first. */
async function entriesIn(db: Db) {
  const s = await load("server/db/schema.ts");
  return (await db
    .select()
    .from(s.auditLog)
    .orderBy(asc(s.auditLog.at), asc(s.auditLog.id))) as (Record<
    string,
    unknown
  > & { id: string; action: string })[];
}

async function settingsIn(db: Db) {
  const s = await load("server/db/schema.ts");
  return db.select().from(s.chapterSettings);
}

/** A database holding the older entries, and what a go-ahead should leave. */
async function fill(db: Db) {
  const ids = await seed(db, [...HOLDING.map((h) => h.entry), ...LEFT_ALONE]);
  const before = await entriesIn(db);
  const expected = before.map((row) => ({
    ...row,
    ...HOLDING[ids.indexOf(row.id)]?.becomes,
  }));
  return { ids, before, expected };
}

async function world(entries?: Fields[], advisor: string | null = NOW) {
  const { createTestDb } = await load("tests/support/db.ts");
  const t = await createTestDb();
  open.push(t);
  const db: Db = t.db;
  const filled = entries
    ? (await seed(db, entries, advisor), undefined)
    : await fill(db);
  const run = async (goAhead: boolean) => {
    const { withholdAdvisorEmail } = await load("server/audit-withhold.ts");
    return withholdAdvisorEmail(db, { goAhead });
  };
  return { db, run, ...filled! };
}

/** The entries the run added itself, apart from the older ones. */
const added = (rows: Awaited<ReturnType<typeof entriesIn>>) =>
  rows.filter((r) => r.action === ACTION);
const older = (rows: Awaited<ReturnType<typeof entriesIn>>) =>
  rows.filter((r) => r.action !== ACTION);

const holdsAnAddress = (text: string) =>
  [NOW, BEFORE].some((a) => text.toLowerCase().includes(a));

describe("Withholding the advisor's email address in older entries", () => {
  it("Confirm every older entry holding the advisor's email address shows withheld in its place and nothing else in it differs", async () => {
    const w = await world();
    const settings = await settingsIn(w.db);

    const result = await w.run(true);

    expect(result).toEqual({
      addresses: 2,
      entries: HOLDING.length,
      columns: HOLDING_COLUMNS,
      changed: HOLDING.length,
    });
    expect(older(await entriesIn(w.db))).toEqual(w.expected);
    // The address alerts go to stays.
    expect(await settingsIn(w.db)).toEqual(settings);
  });

  it("Confirm the change adds one audit entry of its own, made by a developer, that holds no address", async () => {
    const w = await world();
    await w.run(true);

    const entries = added(await entriesIn(w.db));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorKind: "developer",
      actorMemberId: null,
      recordType: "alert-settings",
      recordId: "advisorEmail",
    });
    expect(holdsAnAddress(JSON.stringify(entries[0]))).toBe(false);
  });

  it("Confirm a dry run says how many entries would change and where, and writes nothing", async () => {
    const w = await world();
    const settings = await settingsIn(w.db);

    const result = await w.run(false);

    expect(result).toEqual({
      addresses: 2,
      entries: HOLDING.length,
      columns: HOLDING_COLUMNS,
      changed: 0,
    });
    expect(await entriesIn(w.db)).toEqual(w.before);
    expect(await settingsIn(w.db)).toEqual(settings);
  });

  it("Confirm an address an older entry names is withheld after the advisor's address was cleared, and running again changes nothing", async () => {
    const w = await world(
      [
        { action: "system.advisor-email", summary: CHANGED_TO + BEFORE },
        { summary: `Sent the backup to ${BEFORE.toUpperCase()}.` },
      ],
      null,
    );

    expect(await w.run(true)).toMatchObject({ addresses: 1, changed: 2 });
    const after = await entriesIn(w.db);
    expect(older(after).map((r) => r.summary)).toEqual([
      CHANGED_TO + "withheld",
      "Sent the backup to withheld.",
    ]);

    expect(await w.run(true)).toMatchObject({
      entries: 0,
      columns: {},
      changed: 0,
    });
    expect(await entriesIn(w.db)).toEqual(after);
  });

  it("Confirm running the change again changes nothing and adds no entry", async () => {
    const w = await world();
    await w.run(true);
    const after = await entriesIn(w.db);

    expect(await w.run(true)).toMatchObject({
      entries: 0,
      columns: {},
      changed: 0,
    });
    expect(await entriesIn(w.db)).toEqual(after);
  });

  it("Confirm a log with no entry holding the address is left as it is, with no entry added", async () => {
    const w = await world([{ summary: `Sent the list to ${OTHER}` }]);
    const before = await entriesIn(w.db);

    expect(await w.run(true)).toEqual({
      addresses: 1,
      entries: 0,
      columns: {},
      changed: 0,
    });
    expect(await entriesIn(w.db)).toEqual(before);
  });

  for (const [when, fails] of [
    [
      "one entry can't be rewritten",
      sql`create trigger refuse before update on audit_log for each row when (old.actor_name is not null) execute function refuse()`,
    ],
    [
      "the change's own entry can't be written",
      sql`create trigger refuse before insert on audit_log for each row when (new.action = 'audit-log.withhold-advisor-email') execute function refuse()`,
    ],
  ] as const) {
    it(`Confirm no entry is changed when ${when}`, async () => {
      const w = await world();
      await w.db.execute(
        sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`,
      );
      await w.db.execute(fails);
      const { withholdAdvisorEmail } = await load("server/audit-withhold.ts");
      await expect(
        withholdAdvisorEmail(w.db, { goAhead: true }),
      ).rejects.toThrow();
      expect(await entriesIn(w.db)).toEqual(w.before);
    });
  }

  it("Confirm a search of the audit log for the address finds nothing after the change", async () => {
    const w = await world([
      { action: "system.advisor-email", summary: CHANGED_TO + BEFORE },
      { field: "Email address", before: BEFORE, after: NOW },
      { recordName: `Advisor (${NOW})` },
      { actorKind: "system-admin", actorName: NOW },
      { summary: `Sent the backup to Advisor.Person@Example.ORG.` },
      { field: `Email for ${NOW}` },
    ]);
    const s = await load("server/db/schema.ts");
    await w.db
      .insert(s.featureSwitches)
      .values({ name: "audit-log", state: "everyone" });
    const [admin] = await w.db
      .insert(s.members)
      .values({
        firstName: "Test",
        lastName: "Admin",
        email: "admin@example.test",
      })
      .returning();
    await w.db.insert(s.admins).values({ memberId: admin.id });
    const { listAuditLog } = await load("server/audit-log.ts");
    const found = async (search: string) => {
      const r = await listAuditLog(w.db, { memberId: admin.id }, { search });
      expect(r.ok).toBe(true);
      return r.data.total as number;
    };
    expect(await found(NOW)).toBe(5);
    expect(await found(BEFORE)).toBe(2);

    await w.run(true);

    for (const address of [NOW, NOW.toUpperCase(), BEFORE]) {
      expect(await found(address), address).toBe(0);
    }
  });
});

const SCRIPT = "scripts/withhold-advisor-email.ts";

function runScript(args: string[], databaseUrl?: string) {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.VERCEL_ENV;
  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  const quiet = "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON";
  return spawnSync(process.execPath, [quiet, SCRIPT, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("The withhold-advisor-email command line", () => {
  it("Confirm package.json has a withhold-advisor-email script that runs the command", () => {
    const pkg = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(pkg.scripts["withhold-advisor-email"] ?? "").toContain(SCRIPT);
  });

  for (const args of [[], ["--go-ahead"]]) {
    it(`Confirm "${["withhold-advisor-email", ...args].join(" ")}" without a database address stops, says to set DATABASE_URL and that nothing was changed`, () => {
      const run = runScript(args);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("DATABASE_URL");
      expect(run.stderr).toContain("Nothing was changed.");
    });
  }

  for (const args of [
    ["quokka.typed@example.org"],
    ["--go-ahead", "quokka.typed@example.org"],
    ["--address=quokka.typed@example.org"],
  ]) {
    it(`Confirm the command refuses "${args.join(" ")}" without repeating it, so an address can't be typed in`, () => {
      // Nothing listens here: it has to refuse before it connects.
      const run = runScript(args, "postgres://app:app@127.0.0.1:1/app");
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("Nothing was changed.");
      expect(run.stdout + run.stderr).not.toContain("quokka");
    });
  }

  it("Confirm the address is written nowhere in the command's code", () => {
    for (const file of ["server/audit-withhold.ts", SCRIPT]) {
      const code = readFileSync(path.join(root, file), "utf8");
      expect(code.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi), file).toBeNull();
    }
  });
});

describeOnPostgres("Running withhold-advisor-email on a database", () => {
  async function server() {
    const t = await createPostgresDb();
    open.push(t);
    const db: Db = t.db;
    const url = db.$client.options.connectionString as string;
    return { db, url, ...(await fill(db)) };
  }

  /** It worked, and printed counts: no address and nothing from an entry. */
  function printedCountsOnly(run: ReturnType<typeof runScript>) {
    expect(run.status, run.stderr).toBe(0);
    const printed = run.stdout + run.stderr;
    expect(holdsAnAddress(printed)).toBe(false);
    expect(printed).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}|quokka/i);
  }

  it("Confirm a run without --go-ahead prints how many entries hold the address and changes nothing", async () => {
    const w = await server();

    const run = runScript([], w.url);

    printedCountsOnly(run);
    expect(run.stdout).toMatch(new RegExp(`\\b${HOLDING.length}\\b`));
    expect(await entriesIn(w.db)).toEqual(w.before);
  }, 120_000);

  it("Confirm a run with --go-ahead withholds the address, and a second one changes nothing", async () => {
    const w = await server();

    const first = runScript(["--go-ahead"], w.url);

    printedCountsOnly(first);
    const after = await entriesIn(w.db);
    expect(older(after)).toEqual(w.expected);
    expect(added(after)).toHaveLength(1);

    printedCountsOnly(runScript(["--go-ahead"], w.url));
    expect(await entriesIn(w.db)).toEqual(after);
  }, 180_000);
});
