import { desc } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { backups } from "./db/schema.ts";
import type { ErrorClient } from "./errors.ts";
import type { DailyTask } from "./jobs/handlers.ts";

// The nightly backup runs in GitHub Actions (.github/workflows/backup.yml),
// which can skip scheduled runs, so the daily sweep checks it happened
// (docs/adr/0005). The email to the system admin and the advisor is #228.

const OVERDUE_MS = 48 * 60 * 60 * 1000;

/** When the newest backup reached the bucket, or null if none has. */
export async function newestBackupAt(db: Database): Promise<Date | null> {
  const [row] = await db
    .select({ finishedAt: backups.finishedAt })
    .from(backups)
    .orderBy(desc(backups.finishedAt))
    .limit(1);
  return row?.finishedAt ?? null;
}

/**
 * Reports a missing or overdue backup to error tracking, rather than
 * throwing: a failed task makes QStash repeat the whole sweep, which wouldn't
 * bring a backup. A database error still throws, so that retry can help.
 */
export function checkBackupAge(errors: ErrorClient): DailyTask {
  return async ({ db }) => {
    const newest = await newestBackupAt(db);
    if (newest && now().getTime() - newest.getTime() <= OVERDUE_MS) return;
    errors.captureException(
      new Error(
        newest
          ? `The newest database backup is more than 48 hours old (finished ${newest.toISOString()})`
          : "There's no database backup yet",
      ),
      { properties: { source: "daily-sweep", check: "backup-age" } },
    );
  };
}
