import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import type { Database } from "@/server/db/index.ts";
import * as schema from "@/server/db/schema.ts";

const migrationsFolder = path.join(import.meta.dirname, "../../drizzle");

/**
 * A fresh Postgres inside the test process (PGlite) with every migration in
 * drizzle/ applied. Each call is its own empty database: no Docker, no keys.
 */
export async function createTestDb() {
  const client = new PGlite();
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder });
  return {
    db: db as unknown as Database,
    client,
    close: () => client.close(),
  };
}
