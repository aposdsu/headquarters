// Finishes the clean-up for any deleted account: runs what deleting an account
// does for each one again, so nothing it should have cleared is left.
//   pnpm finish-deletions              says how many accounts it would go through
//   pnpm finish-deletions --go-ahead   does it, one account at a time
// Without --go-ahead it only reads, and only a database on this computer.

import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { "go-ahead": { type: "boolean" } } });
const goAhead = values["go-ahead"] ?? false;

// Checked before anything connects, so nothing is changed.
const address = process.env.DATABASE_URL;
if (!address) {
  console.error(
    "Set DATABASE_URL to the database's address first. Nothing was changed.",
  );
  process.exit(1);
}
const { hostname } = new URL(address);
if (!goAhead && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
  console.error(
    "That database isn't on this computer. Add --go-ahead to clean it up. Nothing was read or changed.",
  );
  process.exit(1);
}

const { getDb } = await import("../server/db/index.ts");
const { countDeleted, finishDeletions } =
  await import("../server/members/finish-deletions.ts");

const db = getDb();
try {
  console.log(
    goAhead
      ? `Went through ${await finishDeletions(db)} deleted accounts.`
      : `${await countDeleted(db)} deleted accounts to go through. Nothing was changed. Add --go-ahead to clean them up.`,
  );
} finally {
  await db.$client.end();
}
