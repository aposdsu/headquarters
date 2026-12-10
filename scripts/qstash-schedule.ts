// Sets the daily sweep's QStash schedule: 6:00 am in the chapter's time zone,
// calling this deployment's address (docs/adr/0005). Safe to repeat.
// Usage: pnpm qstash:schedule
// Vercel runs it before every build (vercel.json). Previews have no QStash
// keys, so it skips there.

import { getDb } from "../server/db/index.ts";
import { getQStashSchedules } from "../server/jobs/qstash.ts";
import { syncSweepSchedule } from "../server/jobs/sweep-schedule.ts";

if (!process.env.QSTASH_URL || !process.env.QSTASH_TOKEN) {
  console.log(
    "QStash isn't set up here (QSTASH_URL, QSTASH_TOKEN), so skipping the sweep schedule.",
  );
  process.exit(0);
}
if (!process.env.BETTER_AUTH_URL) {
  // Without it the schedule would call localhost.
  console.error("Set BETTER_AUTH_URL to the app's address first.");
  process.exit(1);
}

const db = getDb();
try {
  await syncSweepSchedule(db, getQStashSchedules()!);
  console.log("Daily sweep scheduled.");
} finally {
  await db.$client.end();
}
