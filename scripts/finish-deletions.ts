// Finishes the clean-up for any deleted account: runs what deleting an account
// does for each one again, so nothing it should have cleared is left.
//   pnpm finish-deletions              says how many accounts it would go through
//   pnpm finish-deletions --go-ahead   does it, one account at a time
// Without --go-ahead it only reads, and only a database on this computer.
// BETTER_AUTH_SECRET has to be the one the app uses with that database: the
// mark it leaves of an APOonline ID can't be made again with another.
// CHAPTER_CONTACT_EMAIL has to be the app's too, so that address keeps the
// calendars shared with it.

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
const hosted = !["localhost", "127.0.0.1", "[::1]"].includes(
  new URL(address).hostname,
);
if (!goAhead && hosted) {
  console.error(
    "That database isn't on this computer. Add --go-ahead to clean it up. Nothing was read or changed.",
  );
  process.exit(1);
}
if (goAhead && !process.env.BETTER_AUTH_SECRET) {
  console.error(
    "Set BETTER_AUTH_SECRET to the one the app uses with this database first. Nothing was changed.",
  );
  process.exit(1);
}

// Someone who left may have used the chapter's own contact address, which keeps
// its calendars. Without it here, the clean-up would take them away.
if (goAhead && !process.env.CHAPTER_CONTACT_EMAIL?.includes("@")) {
  console.error(
    "Set CHAPTER_CONTACT_EMAIL to the one the app uses first, or the chapter's contact address could lose its calendars. Nothing was changed.",
  );
  process.exit(1);
}

const { getDb } = await import("../server/db/index.ts");
const { countDeleted, finishDeletions, FinishDeletionsError } =
  await import("../server/members/finish-deletions.ts");

const db = getDb();
try {
  console.log(
    goAhead
      ? `Went through ${await finishDeletions(db, { hosted })} deleted accounts.`
      : `${await countDeleted(db)} deleted accounts to go through. Nothing was changed. Add --go-ahead to clean them up.`,
  );
} catch (error) {
  if (!(error instanceof FinishDeletionsError)) throw error;
  console.error(`${error.message} Nothing was changed.`);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
