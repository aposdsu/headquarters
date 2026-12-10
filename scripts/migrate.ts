// Applies the committed migrations in drizzle/ to the database.
// Usage: pnpm db:migrate
// Uses the direct address (DATABASE_URL_UNPOOLED), because Neon's pooled
// address can't hold the session a migration needs; falls back to DATABASE_URL
// for a plain Postgres such as CI's.

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL_UNPOOLED or DATABASE_URL first.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await migrate(drizzle({ client }), { migrationsFolder: "drizzle" });
  console.log("Migrations applied.");
} finally {
  await client.end();
}
