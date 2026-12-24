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
// A preview has a database of its own beside the shared development one, wiped
// and seeded again by each build, so a pull request's changes to the tables
// never reach another preview, and one that's changed or closed leaves nothing
// behind.
//
// The dev site has one of its own there too. It's kept from build to build, so
// each change meets rows, as it will on the live database, and it's filled with
// the made-up chapter when it's empty.

import { execFileSync } from "node:child_process";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { addChairRoleAsSystemAdmin } from "../server/actions/setup.ts";
import * as schema from "../server/db/schema.ts";
import {
  databaseAddress,
  finishedPreviewDatabases,
  ownDatabase,
  previewDatabase,
  verifiedAddress,
} from "../server/db/address.ts";
import {
  connectSendingAccount,
  isSendingAccountConnected,
} from "../server/mocks/sending-account.ts";
import { mockSettings } from "../server/mocks/settings.ts";
import { siteOf } from "../server/site.ts";
import { fillDevSite } from "./dev-database.ts";
import { applyMigrations } from "./migrations.ts";
import { wipePreviewDatabase } from "./preview-database.ts";

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL_UNPOOLED or DATABASE_URL first.");
  process.exit(1);
}

const preview = previewDatabase();
const own = ownDatabase();
if (own) await makeOwnDatabase(url, own);

const client = new pg.Client({
  connectionString: verifiedAddress(databaseAddress(url)),
});
await client.connect();
try {
  const db = drizzle({ client, schema });
  if (preview) {
    await wipePreviewDatabase(db, preview);
    console.log(`Wiped this preview's own database, ${preview}.`);
  }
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
  if (siteOf() === "dev") {
    console.log(await fillDevSite(db));
    const settings = mockSettings();
    if (!(await isSendingAccountConnected(db, settings))) {
      await connectSendingAccount(db, settings);
      console.log("Connected the made-up sending account.");
    }
  }
} finally {
  await client.end();
}
if (preview)
  execFileSync(process.execPath, ["scripts/seed.ts"], { stdio: "inherit" });

/**
 * Makes this preview's or the dev site's database when it has none yet, and
 * drops the ones whose pull requests are closed. A preview's name is checked to
 * be preview_ and a number, and the dev site's is fixed, so they're safe to
 * write into these commands, which take no parameters.
 */
async function makeOwnDatabase(shared: string, name: string) {
  const client = new pg.Client({
    connectionString: verifiedAddress(shared),
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ datname: string }>(
      "SELECT datname FROM pg_database",
    );
    const names = rows.map((row) => row.datname);
    if (!names.includes(name)) await client.query(`CREATE DATABASE ${name}`);
    const finished = finishedPreviewDatabases(
      names,
      process.env.OPEN_PULL_REQUESTS ?? "",
    );
    for (const old of finished) {
      // One that can't be dropped now is tried again by the next preview.
      await client.query(`DROP DATABASE IF EXISTS ${old} WITH (FORCE)`).then(
        () => console.log(`Dropped ${old}: its pull request is closed.`),
        (error: Error) =>
          console.warn(`Couldn't drop ${old}: ${error.message}`),
      );
    }
  } finally {
    await client.end();
  }
}
