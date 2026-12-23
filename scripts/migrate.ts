// Applies the committed migrations in drizzle/ to the database.
// Usage: pnpm db:migrate
// Uses the direct address (DATABASE_URL_UNPOOLED), because Neon's pooled
// address can't hold the session a migration needs; falls back to DATABASE_URL
// for a plain Postgres such as CI's. Vercel runs it before every build
// (vercel.json).
//
// It applies every migration the database hasn't recorded, whatever its date
// (scripts/migrations.ts), so migrations from pull requests merged in any order
// all reach every database.
//
// ponytail: every preview migrates the one development database, so a preview
// of a pull request that's later closed, or whose migration is regenerated,
// leaves it out of step with main ("already exists"). The fix is to wipe it
// and migrate from scratch: a preview built with RESET_PREVIEW_DATABASE=1 does
// that (the preview workflow's reset_database option sets it), then seeds the
// made-up chapter again, since local development uses the same database. It
// refuses outside a Vercel preview build.
// A Neon branch per preview would remove this, if it starts happening often.

import { execFileSync } from "node:child_process";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { addChairRoleAsSystemAdmin } from "../server/actions/setup.ts";
import { verifiedAddress } from "../server/db/address.ts";
import * as schema from "../server/db/schema.ts";
import { applyMigrations } from "./migrations.ts";

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL_UNPOOLED or DATABASE_URL first.");
  process.exit(1);
}

const reset = process.env.RESET_PREVIEW_DATABASE === "1";
if (reset && process.env.VERCEL_ENV !== "preview") {
  console.error(
    "RESET_PREVIEW_DATABASE wipes the database, so it only runs in a Vercel preview build. Nothing was changed.",
  );
  process.exit(1);
}

const client = new pg.Client({ connectionString: verifiedAddress(url) });
await client.connect();
try {
  if (reset) {
    await client.query(
      "DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;",
    );
    console.log("Wiped the preview database.");
  }
  const db = drizzle({ client, schema });
  const applied = await applyMigrations(db, "drizzle");
  for (const tag of applied) console.log(`Applied ${tag}.`);
  console.log(
    applied.length > 0 ? "Migrations applied." : "No migrations to apply.",
  );
  // A chapter set up before setup saved its starter Chair role gets it once.
  // Remove this once every database has it.
  const chair = await addChairRoleAsSystemAdmin(db, {});
  if (chair.ok && chair.data.added)
    console.log("Added the starter Chair role.");
} finally {
  await client.end();
}
if (reset)
  execFileSync(process.execPath, ["scripts/seed.ts"], { stdio: "inherit" });
