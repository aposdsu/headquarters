import { attachDatabasePool } from "@vercel/functions";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { logError } from "../log.ts";
import { databaseAddress, verifiedAddress } from "./address.ts";
import * as schema from "./schema.ts";

export { schema };

/** Any HQ database: the app's pg connection, or PGlite in tests. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

let db: NodePgDatabase<typeof schema> & { $client: pg.Pool };

/**
 * The app's database, over node-postgres to Neon's pooled address,
 * the same driver tests and CI use against an ordinary Postgres. Made on first
 * use, so building the app needs no database. One or two connections that
 * close after a few idle seconds, so the function doesn't hold Neon awake;
 * attachDatabasePool closes them before Vercel suspends the function.
 */
export function getDb() {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL isn't set.");
    const pool = new pg.Pool({
      connectionString: verifiedAddress(databaseAddress(url)),
      max: 2,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 10_000,
    });
    // A dropped idle connection (Neon restarting, a network blip) is reported
    // here; without a listener Node treats it as a crash. The pool replaces
    // the connection on the next query.
    pool.on("error", (error) => {
      logError("Idle database connection failed", error);
    });
    attachDatabasePool(pool);
    db = drizzle({ client: pool, schema });
  }
  return db;
}
