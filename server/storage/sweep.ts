import { and, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { recordAudit } from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";
import { removeStoredFile } from "./files.ts";
import { canBeUnused, isInUse } from "./in-use.ts";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Part of the daily sweep: uploads never confirmed a day after their link was
 * made are deleted through their record, each with an audit entry saying HQ
 * did it (a timed rule).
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
      await recordAudit(tx, "hq", {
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

/**
 * Part of the daily sweep: a finished upload that no saved record, saved draft
 * or setting uses a day after it was made was left by a form that was never
 * saved, or by a picture taken out of a saved page. Each is deleted through its
 * record with an audit entry saying HQ did it.
 */
export async function sweepUnusedUploads(
  db: Database,
): Promise<{ deleted: number }> {
  const old = await db
    .select()
    .from(storedFiles)
    .where(
      and(
        isNotNull(storedFiles.confirmedAt),
        isNull(storedFiles.deletedAt),
        lt(storedFiles.createdAt, new Date(now().getTime() - DAY)),
      ),
    );
  let deleted = 0;
  for (const file of old) {
    if (!canBeUnused(file.kind)) continue;
    // The check and the deletion share a transaction; a failure leaves the
    // file for the next day's sweep.
    const gone = await db.transaction(async (tx) => {
      // The record is locked first, so a save that holds the file finishes
      // before the check, and one that starts later finds it deleted.
      const [held] = await tx
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.id, file.id), isNull(storedFiles.deletedAt)))
        .for("update");
      if (!held || (await isInUse(tx, held))) return false;
      await removeStoredFile(tx, held, null, "Upload never used");
      await recordAudit(tx, "hq", {
        action: "files.delete",
        summary: "Deleted an upload that no saved page used",
        recordType: "stored_file",
        recordId: file.id,
        recordName: file.kind,
      });
      return true;
    });
    if (gone) deleted++;
  }
  return { deleted };
}
