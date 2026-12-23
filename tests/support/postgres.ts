import { randomUUID } from "node:crypto";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { describe } from "vitest";
import type { Database } from "@/server/db/index.ts";
import * as schema from "@/server/db/schema.ts";
import { applyMigrations } from "../../scripts/migrations.ts";

// A real Postgres, for tests where two requests overlap: the one inside the
// test process (db.ts) has a single connection, so there one always finishes
// before the next starts.

const SERVER =
  process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/app";

async function onServer<T>(run: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({
    connectionString: SERVER,
    connectionTimeoutMillis: 2_000,
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

const reachable = await onServer(async () => true).catch(() => false);

/** describe(), skipped where no Postgres answers, except in CI, which has one. */
export const describeOnPostgres = describe.skipIf(
  !reachable && !process.env.CI,
);

/** A database of its own with every migration applied, dropped by `close`. */
export async function createPostgresDb() {
  const name = `hq_${randomUUID().replaceAll("-", "")}`;
  await onServer((c) => c.query(`create database ${name}`));
  const url = new URL(SERVER);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.href, max: 8 });
  pool.on("error", () => {});
  const db = drizzle({ client: pool, schema });
  await applyMigrations(db, path.join(import.meta.dirname, "../../drizzle"));
  return {
    db: db as unknown as Database,
    /** Runs these in a transaction of its own, which `release` ends. */
    async hold(...statements: { text: string; values?: unknown[] }[]) {
      const client = await pool.connect();
      await client.query("begin");
      for (const s of statements) await client.query(s.text, s.values);
      return async () => {
        await client.query("commit");
        client.release();
      };
    },
    /** Waits until this many requests are held up by another's lock. */
    async heldUp(count: number) {
      for (let i = 0; i < 100; i++) {
        const { rows } = await pool.query<{ n: number }>(
          "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if (rows[0]!.n >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`${count} requests never waited at the same time.`);
    },
    async close() {
      await pool.end();
      await onServer((c) => c.query(`drop database ${name} with (force)`));
    },
  };
}
