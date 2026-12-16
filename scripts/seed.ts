// Fills an empty, migrated database with the made-up chapter.
// Usage: pnpm db:seed (after pnpm db:migrate). Never run it on production.
// The current term is made to cover the day it runs.

import { chapterToday } from "../server/chapter-time.ts";
import { getDb } from "../server/db/index.ts";
import { seed } from "../server/db/seed.ts";

const db = getDb();
try {
  // The made-up chapter is on Pacific time.
  await seed(db, { today: chapterToday("America/Los_Angeles") });
  console.log("Seeded the made-up chapter.");
} finally {
  await db.$client.end();
}
