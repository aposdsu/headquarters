// Checks that the version live today still works on a changed database. While a
// new version goes live, the old one keeps running for a moment on the database
// the new one has already changed, so a change it can't work with breaks HQ for
// whoever is using it then.
//
// CI's job for it has the live version's code, built, and a database that its own
// migrations and test data set up, with the change's drizzle/ put in place of its
// own. This applies the new migrations to it, then runs the live version's own
// browser tests of the main journeys.
//
// Usage: node scripts/live-on-changed.ts changed <ref>
//   Writes database=true for the workflow when the database's files differ from
//   the ref's. It runs before any package is installed, so this file imports only
//   what Node has.
// Usage: node scripts/live-on-changed.ts try
//   Applies the migrations and runs the journeys, from the folder with the live
//   version's code.

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

/**
 * The browser specs that run, each because of what it reads and saves. Between
 * them they take about six minutes at one width.
 */
export const JOURNEYS = [
  // Accounts, sessions and passwords: without them nobody gets in.
  "tests/acceptance/sign-in.spec.ts",
  // The page everyone lands on, which reads the most areas at once: progress,
  // announcements, tasks, dues, events and files.
  "tests/acceptance/home-blocks.spec.ts",
  // Opening an event, signing up and cancelling, and an officer making and
  // changing one.
  "tests/acceptance/events.spec.ts",
  // Checking in, and the organiser's list of who's there.
  "tests/acceptance/check-in.spec.ts",
  // An officer saving changes to the members themselves.
  "tests/acceptance/member-update.spec.ts",
];

export const MIGRATION_FAILED =
  "The new migrations failed on a copy of the live setup that already has rows in it. The error is in the log above. A new column needs a default or has to allow empty, and a new rule has to fit the rows already saved. If what failed is code that reads the database, the version live today still uses what this change removes: split it into two steps, first add, then remove once nothing live uses it.";

export const LIVE_VERSION_FAILED =
  "The version live today can't work with this database change: its own tests, listed above, fail on the changed tables. It keeps running on them while the new version goes live, so members would see those errors. Split the change into two steps, each its own pull request. First add: the new column or table, and the code that uses it instead of the old one. Then, once that is live and nothing live uses the old one, remove it. A rename is an add and a remove too. To remove a column, the first step also takes it out of server/db/schema.ts and lets it be empty in the database, and leaves the drop out of the migration, because every insert and full select names each column in that file. A journey already broken there fails the same way, so check that too.";

/** Whether a change to these files changes the database. */
export const changesDatabase = (files: string[]) =>
  files.some((file) => file.startsWith("drizzle/"));

/** What picks the tests made for desktop alone, as the config does. */
export const DESKTOP_ONLY = "@desktop(?![\\w-])";

/**
 * The commands for the journeys: every test that runs at phone size, then the
 * ones marked for desktop alone, which phone size leaves out. A test marked
 * for both runs in the first, so nothing runs twice.
 */
export function journeysCommands(
  e2e: string,
  exists: (spec: string) => boolean,
): string[] {
  // One this change renames has its new name here and its old one there.
  const specs = JOURNEYS.filter(exists);
  if (specs.length === 0)
    throw new Error(
      "The live version has none of the browser specs listed in scripts/live-on-changed.ts. Update the list.",
    );
  // Retried once, so a test that fails now and then isn't blamed on the change.
  // Ten failures say enough, and a broken table would fail every test slowly.
  const options = "--retries=1 --max-failures=10";
  return [
    `${e2e} ${specs.join(" ")} --project=phone ${options}`,
    `${e2e} ${specs.join(" ")} --project=desktop --grep "${DESKTOP_ONLY}" --pass-with-no-tests ${options}`,
  ];
}

function run(command: string): boolean {
  console.log(`> ${command}`);
  return spawnSync(command, { shell: true, stdio: "inherit" }).status === 0;
}

function fail(message: string): never {
  console.log(`::error title=The live version on the new database::${message}`);
  process.exit(1);
}

if (import.meta.main) {
  const [mode, ref] = process.argv.slice(2);
  if (mode === "changed" && ref) {
    // Without --no-renames, a file moved out of drizzle/ shows only where it went.
    const files = execFileSync(
      "git",
      ["diff", "--name-only", "--no-renames", ref, "HEAD"],
      { encoding: "utf8" },
    ).split("\n");
    const changed = changesDatabase(files);
    console.log(
      changed
        ? "The database changed, so the version live today is tried on it."
        : "The database didn't change, so the version live today isn't tried on it.",
    );
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, `database=${changed}\n`);
  } else if (mode === "try") {
    const { commands } = JSON.parse(readFileSync("agency.json", "utf8"));
    const journeys = journeysCommands(commands.e2e, existsSync);
    if (!run("pnpm db:migrate")) fail(MIGRATION_FAILED);
    for (const journey of journeys)
      if (!run(journey)) fail(LIVE_VERSION_FAILED);
  } else {
    console.error("Usage: live-on-changed.ts changed <ref> | try");
    process.exit(1);
  }
}
