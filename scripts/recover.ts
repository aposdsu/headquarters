// Creates or resets the system admin login when nobody can get in
// (docs/adr/0012). Run from a computer with the production database's address:
//   pnpm recover --email <address>   creates the login
//   pnpm recover --reset             resets its password and two-step sign-in
// Prints a password once. Two-step sign-in is set up at the next sign-in.

import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { email: { type: "string" }, reset: { type: "boolean" } },
});

// Checked before anything connects, so nothing is changed.
if (!process.env.DATABASE_URL) {
  console.error(
    "Set DATABASE_URL to the database's address first. Nothing was changed.",
  );
  process.exit(1);
}

const { getDb } = await import("../server/db/index.ts");
const { recoverSystemAdmin, RecoveryError } =
  await import("../server/recovery.ts");

const db = getDb();
try {
  const result = await recoverSystemAdmin(db, values);
  console.log(
    result.created
      ? "Created the system admin login."
      : "Reset the system admin login. Its sessions were signed out.",
  );
  console.log(`Email: ${result.email}`);
  console.log(`One-time password: ${result.password}`);
  console.log(
    "It's shown only now. Two-step sign-in must be set up at the next sign-in.",
  );
} catch (error) {
  if (!(error instanceof RecoveryError)) throw error;
  console.error(`${error.message} Nothing was changed.`);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
