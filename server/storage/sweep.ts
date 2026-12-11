import { and, isNull, lt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { auditLog, storedFiles } from "../db/schema.ts";
import { removeStoredFile } from "./files.ts";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Part of the daily sweep: uploads never confirmed a day after their link was
 * made are deleted through their record, each with an audit entry that has
 * no member behind it (a timed rule).
 */
export async function sweepUnconfirmedUploads(
  db: Database,
): Promise<{ deleted: number }> {
  const stale = await db
    .select()
    .from(storedFiles)
    .where(
      and(
        isNull(storedFiles.confirmedAt),
        isNull(storedFiles.deletedAt),
        lt(storedFiles.createdAt, new Date(now().getTime() - DAY)),
      ),
    );
  // One transaction each, so one failure leaves the rest deleted.
  for (const file of stale) {
    await db.transaction(async (tx) => {
      await removeStoredFile(tx, file, null, "Upload never finished");
      await tx.insert(auditLog).values({
        at: now(),
        actorMemberId: null,
        action: "files.delete",
        summary: "Deleted an upload that was never finished",
        recordType: "stored_file",
        recordId: file.id,
        recordName: file.kind,
      });
    });
  }
  return { deleted: stale.length };
}
