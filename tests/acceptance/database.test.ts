// Acceptance tests for the database connection, migrations, test data
// and a pinnable clock. There is no screen, so these are Vitest
// integration tests (PGlite), not Playwright. Project modules and database
// packages are loaded with load() so a missing module fails only the test that
// needs it, with a plain "cannot find" message, instead of the whole file.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

function readJournal(): { tag: string }[] {
  const file = join(root, "drizzle/meta/_journal.json");
  expect(existsSync(file), "drizzle/meta/_journal.json is committed").toBe(
    true,
  );
  return JSON.parse(readFileSync(file, "utf8")).entries;
}

// Cleanup that never hides the real failure when the clock is missing.
async function unpinIfPossible() {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
}

async function publicRows(client: {
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
}) {
  const tables = (
    await client.query(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'
       order by table_name`,
    )
  ).rows.map((r) => String(r.table_name));
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const rows = (
      await client.query(`select to_jsonb(t)::text as r from public."${t}" t`)
    ).rows.map((r) => String(r.r));
    out[t] = rows.sort();
  }
  return out;
}

describe("Migrations", () => {
  it("Confirm the migrate command creates the schema from the committed SQL files", async () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(
      String(pkg.scripts["db:migrate"]),
      "pnpm db:migrate exists",
    ).toContain("migrate");
    expect(
      String(pkg.scripts["db:generate"]),
      "pnpm db:generate exists",
    ).toContain("generate-migration");
    expect(existsSync(join(root, "drizzle.config.ts"))).toBe(true);
    expect(existsSync(join(root, "scripts/migrate.ts"))).toBe(true);

    const entries = readJournal();
    expect(entries.length).toBeGreaterThan(0);
    const sqlFiles = readdirSync(join(root, "drizzle")).filter((f) =>
      f.endsWith(".sql"),
    );
    for (const e of entries) expect(sqlFiles).toContain(`${e.tag}.sql`);
    // Every other file is a timestamped migration, outside the journal.
    const journalFiles = new Set(entries.map((e) => `${e.tag}.sql`));
    for (const f of sqlFiles) {
      if (!journalFiles.has(f)) expect(f).toMatch(/^\d{14}_.+\.sql$/);
    }

    // Applying the committed files, in file order, to an empty database
    // creates the schema.
    const { PGlite } = await load("@electric-sql/pglite");
    const { drizzle } = await load("drizzle-orm/pglite");
    const { applyMigrations } = await load("@root/scripts/migrations.ts");
    const client = new PGlite();
    try {
      await applyMigrations(drizzle(client), join(root, "drizzle"));
      const cols = (await client.query(
        `select column_name from information_schema.columns
         where table_schema = 'public' and table_name = 'members'`,
      )) as { rows: { column_name: string }[] };
      expect(cols.rows.map((c) => c.column_name).sort()).toEqual(
        expect.arrayContaining([
          "created_at",
          "email",
          "first_name",
          "id",
          "last_name",
        ]),
      );
    } finally {
      await client.close();
    }
  });

  it("Confirm the database addresses are documented in .env.example", () => {
    const file = join(root, ".env.example");
    expect(existsSync(file)).toBe(true);
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/^DATABASE_URL=/m);
    expect(text).toMatch(/^DATABASE_URL_UNPOOLED=/m);
  });
});

describe("Test database", () => {
  const saved = process.env.DATABASE_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  });

  it("Confirm an integration test gets its own fresh PGlite database with every migration applied, without Docker", async () => {
    delete process.env.DATABASE_URL; // nothing outside the process is needed
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { members } = await load("@root/server/db/schema.ts");
    const { readMigrations } = await load("@root/scripts/migrations.ts");
    const total = readMigrations(join(root, "drizzle")).length;

    const a = await createTestDb();
    const b = await createTestDb();
    try {
      const applied = await a.client.query(
        `select count(*)::int as n from drizzle.__drizzle_migrations`,
      );
      expect(applied.rows[0]).toEqual({ n: total });

      await a.db.insert(members).values({
        firstName: "Only",
        lastName: "InA",
        email: "only-in-a@example.test",
      });
      expect(await a.db.select().from(members)).toHaveLength(1);
      expect(await b.db.select().from(members)).toHaveLength(0);
    } finally {
      await a.close();
      await b.close();
    }
  });
});

describe("Production driver", () => {
  const saved = process.env.DATABASE_URL;
  afterEach(() => {
    vi.resetModules();
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  });

  it("Confirm the app builds its connection lazily with the pg driver, a pool of at most two and a short idle timeout", async () => {
    process.env.DATABASE_URL = "postgres://u:p@127.0.0.1:1/none";
    const pg = await load("pg");
    const spy = vi.spyOn(
      (pg.default ?? pg) as { Pool: new () => unknown },
      "Pool",
    );
    vi.resetModules();
    const mod = await load("@root/server/db/index.ts");
    expect(spy, "importing server/db opens no pool").not.toHaveBeenCalled();
    const db = mod.getDb();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(mod.getDb(), "one pool is reused").toBe(db);
    const pool = db.$client;
    try {
      expect(pool.options.max).toBeLessThanOrEqual(2);
      expect(pool.options.idleTimeoutMillis).toBeGreaterThan(0);
      expect(pool.options.idleTimeoutMillis).toBeLessThanOrEqual(30_000);
    } finally {
      await pool.end();
      spy.mockRestore();
    }
  });

  // Skipped outside CI. In CI it needs DATABASE_URL pointing at the
  // throwaway Postgres service container, already migrated and seeded.
  it.skipIf(!process.env.CI)(
    "Confirm CI's end-to-end run connects to a throwaway Postgres through the app's own pg connection",
    async () => {
      expect(
        process.env.DATABASE_URL,
        "CI must set DATABASE_URL to the Postgres service container",
      ).toBeTruthy();
      vi.resetModules();
      const { getDb } = await load("@root/server/db/index.ts");
      const { sql } = await load("drizzle-orm");
      const db = getDb();
      try {
        const pg = await load("pg");
        expect(db.$client).toBeInstanceOf((pg.default ?? pg).Pool);
        const members = await db.execute(
          sql`select count(*)::int as n from members`,
        );
        expect(members.rows[0].n).toBeGreaterThan(0); // migrated and seeded
        const applied = await db.execute(
          sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
        );
        const { readMigrations } = await load("@root/scripts/migrations.ts");
        expect(applied.rows[0].n).toBe(
          readMigrations(join(root, "drizzle")).length,
        );
      } finally {
        await db.$client.end();
      }
    },
  );
});

describe("Seed", () => {
  afterEach(async () => {
    await unpinIfPossible();
  });

  it("Confirm the seed command fills two empty databases with exactly the same records", async () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(String(pkg.scripts["db:seed"]), "pnpm db:seed exists").toContain(
      "scripts/seed.ts",
    );
    expect(existsSync(join(root, "scripts/seed.ts"))).toBe(true);

    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { seed } = await load("@root/server/db/seed.ts");
    const { pinClock } = await load("@root/server/clock.ts");
    const a = await createTestDb();
    const b = await createTestDb();
    try {
      pinClock(new Date("2031-01-01T00:00:00Z"));
      await seed(a.db);
      pinClock(new Date("2040-06-15T12:34:56Z")); // different moment, same data
      await seed(b.db);

      const rowsA = await publicRows(a.client);
      const rowsB = await publicRows(b.client);
      expect(Object.keys(rowsA)).toContain("members");
      expect(rowsA.members.length).toBeGreaterThan(0);
      expect(rowsB).toEqual(rowsA); // every row of every table
    } finally {
      await a.close();
      await b.close();
    }
  });
});

describe("Clock", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await unpinIfPossible();
  });

  it("Confirm server code asking for the current time gets the date a test pinned", async () => {
    const { now, pinClock, unpinClock } = await load("@root/server/clock.ts");
    const date = new Date("2030-03-04T05:06:07.000Z");
    pinClock(date);
    expect(now().toISOString()).toBe("2030-03-04T05:06:07.000Z");
    now().setFullYear(1999); // a caller changing its copy cannot move the pin
    expect(now().toISOString()).toBe("2030-03-04T05:06:07.000Z");
    unpinClock();
    expect(Math.abs(now().getTime() - Date.now())).toBeLessThan(5_000);
  });

  it("Confirm pinning the clock is refused in production", async () => {
    const { pinClock } = await load("@root/server/clock.ts");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => pinClock(new Date("2030-01-01T00:00:00Z"))).toThrow();
  });

  it("Confirm every server file asks server/clock.ts for the time instead of reading the system clock", async () => {
    await load("@root/server/clock.ts"); // the clock must exist first
    const bad: string[] = [];
    const walk = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (
          /\.(ts|tsx)$/.test(name) &&
          !p.endsWith(join("server", "clock.ts"))
        ) {
          const text = readFileSync(p, "utf8");
          if (/Date\.now\s*\(|new Date\s*\(\s*\)/.test(text))
            bad.push(p.slice(root.length + 1));
        }
      }
    };
    walk(join(root, "server"));
    walk(join(root, "app"));
    expect(bad).toEqual([]);
  });
});

describe("Health route", () => {
  const saved = process.env.DATABASE_URL;
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("pg");
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  });

  it("Confirm the health route answers OK without opening a database connection", async () => {
    process.env.DATABASE_URL = "postgres://u:p@127.0.0.1:1/unreachable";
    let poolsOpened = 0;
    vi.doMock("pg", () => {
      class Pool {
        constructor() {
          poolsOpened++;
        }
      }
      return { default: { Pool }, Pool };
    });

    const route = await load("@root/app/health/route.ts");
    const res = await route.GET(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("OK");
    expect(poolsOpened).toBe(0);
  });

  it("Confirm the health route's code never imports server/db, directly or indirectly", () => {
    const entry = join(root, "app/health/route.ts");
    expect(existsSync(entry), "app/health/route.ts exists").toBe(true);
    const seen = new Set<string>();
    const queue = [entry];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(
        /(?:from|import)\s*\(?\s*["']([^"']+)["']/g,
      )) {
        const spec = m[1];
        const base = spec.startsWith("@/")
          ? join(root, spec.slice(2))
          : spec.startsWith(".")
            ? resolve(dirname(file), spec)
            : null;
        if (!base) {
          expect(spec, `${file} imports a database package`).not.toMatch(
            /^(pg|drizzle-orm|@vercel\/functions|@electric-sql\/pglite)(\/|$)/,
          );
          continue;
        }
        const found = [
          base,
          `${base}.ts`,
          `${base}.tsx`,
          join(base, "index.ts"),
        ].find((c) => existsSync(c) && statSync(c).isFile());
        if (found) {
          expect(found.replaceAll("\\", "/")).not.toMatch(
            /\/server\/db(\/|\.ts$)/,
          );
          queue.push(found);
        }
      }
    }
  });
});
