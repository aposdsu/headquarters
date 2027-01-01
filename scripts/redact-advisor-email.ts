// Redacts the advisor's email address in older audit log entries: each one that
// spells it out shows "withheld" instead, and nothing else in it changes.
//   pnpm redact-advisor-email              dry run: says how many would change
//   pnpm redact-advisor-email --go-ahead   changes them, in one transaction
// Run from a computer with that database's address in DATABASE_URL. The address
// to redact is read from the database, so it's never typed. Safe to run again.
// It prints counts only.

import { parseArgs } from "node:util";

function options(): { goAhead: boolean } {
  try {
    const { values } = parseArgs({
      options: { "go-ahead": { type: "boolean" } },
    });
    return { goAhead: values["go-ahead"] ?? false };
  } catch {
    // The parser's own message repeats what was typed, which could be an
    // address.
    console.error(
      "The only option is --go-ahead. No address is needed: it's read from the database. Nothing was changed.",
    );
    process.exit(1);
  }
}

const { goAhead } = options();

// Checked before anything connects, so nothing is changed.
if (!process.env.DATABASE_URL) {
  console.error(
    "Set DATABASE_URL to the database's address first. Nothing was changed.",
  );
  process.exit(1);
}

const { getDb } = await import("../server/db/index.ts");
const { redactAdvisorEmail } = await import("../server/audit-redaction.ts");

const db = getDb();
try {
  const result = await redactAdvisorEmail(db, { goAhead });
  console.log(`Addresses looked for: ${result.addresses}`);
  console.log(`Audit log entries holding one: ${result.entries}`);
  for (const [column, n] of Object.entries(result.columns)) {
    console.log(`  in ${column}: ${n}`);
  }
  console.log(
    goAhead
      ? `Redacted ${result.changed} of ${result.entries} entries.`
      : "Dry run: nothing was changed. Add --go-ahead to redact them.",
  );
} catch (error) {
  // A database error can quote a row or a query's values, so only its code is
  // printed.
  const { code, cause } = error as {
    code?: string;
    cause?: { code?: string };
  };
  console.error(
    `It failed (${cause?.code ?? code ?? "no error code"}). Nothing was changed.`,
  );
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
