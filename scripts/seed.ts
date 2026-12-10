// Fills an empty, migrated database with the made-up chapter.
// Usage: pnpm db:seed (after pnpm db:migrate). Never run it on production.

import { getDb } from "../server/db/index.ts";
import { seed } from "../server/db/seed.ts";

const db = getDb();
try {
  await seed(db);
  console.log("Seeded the made-up chapter.");
} finally {
  await db.$client.end();
}
