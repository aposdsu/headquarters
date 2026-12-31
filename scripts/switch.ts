// Lists the feature switches, or changes one, for when nobody can sign in to
// change them on the Feature switches page. Run from a computer with the
// production database's address:
//   pnpm switch list                              every switch, who it's on for, last change
//   pnpm switch <name> off                        nobody sees it
//   pnpm switch <name> everyone                   every member sees it
//   pnpm switch <name> some <who>...              only the people named
// <who> is a group, position, account type or member by name (a member by
// full name or email). Write group:Testers, position:..., type:... or
// member:... when a name could be more than one of them. Each change is
// recorded in the audit log as made by a developer.

// A module, so the top-level awaits below type-check.
export {};

// Checked before anything connects, so nothing is changed.
if (!process.env.DATABASE_URL) {
  console.error(
    "Set DATABASE_URL to the database's address first. Nothing was changed.",
  );
  process.exit(1);
}

const [first, ...rest] = process.argv.slice(2);
const usage =
  "Use: pnpm switch list, or pnpm switch <name> off|everyone|some <who>...";

const { getDb } = await import("../server/db/index.ts");
const { changeSwitch, formatList, listSwitches, SwitchCommandError } =
  await import("../server/features/command.ts");

const db = getDb();
try {
  if (first === "list" && rest.length === 0) {
    console.log(formatList(await listSwitches(db)));
  } else if (first && rest[0]) {
    const { waits } = await changeSwitch(db, first, rest[0], rest.slice(1));
    console.log(`Changed ${first}. People see it within a minute.`);
    if (waits) {
      console.log(
        "Anyone who just lost Messages can stay connected until the app next does its waiting work, by 6:00 am at the latest. Changing the switch on the Feature switches page disconnects them at once.",
      );
    }
  } else {
    console.error(`${usage} Nothing was changed.`);
    process.exitCode = 1;
  }
} catch (error) {
  if (!(error instanceof SwitchCommandError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
