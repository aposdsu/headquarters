import { and, isNotNull, isNull, sum } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { storedFiles, unrecordedFiles } from "../db/schema.ts";
import { messagesSpace } from "../messages/space.ts";
import { listKeys } from "./client.ts";

/**
 * The daily check: lists the bucket and keeps the keys that
 * have no stored_files record, for the System page. Never deletes anything:
 * a file with no record is for the system admin to look at.
 */
export async function runDailyStorageCheck(
  db: Database,
): Promise<{ unrecorded: string[] }> {
  const { bucket, keys } = await listKeys();
  const recorded = new Set(
    (await db.select({ key: storedFiles.key }).from(storedFiles)).map(
      (r) => r.key,
    ),
  );
  const unrecorded = keys.filter((key) => !recorded.has(key));
  await db.transaction(async (tx) => {
    await tx.delete(unrecordedFiles);
    if (unrecorded.length) {
      await tx
        .insert(unrecordedFiles)
        .values(unrecorded.map((key) => ({ key, bucket, foundAt: now() })));
    }
  });
  return { unrecorded };
}

/** Keys the last daily check found in R2 with no record. */
export async function getUnrecordedFiles(db: Database): Promise<string[]> {
  const rows = await db
    .select({ key: unrecordedFiles.key })
    .from(unrecordedFiles);
  return rows.map((r) => r.key);
}

/** Bytes of the files HQ has a record of. */
export async function getRecordedBytes(db: Database): Promise<number> {
  const [row] = await db
    .select({ bytes: sum(storedFiles.size) })
    .from(storedFiles)
    .where(
      and(isNotNull(storedFiles.confirmedAt), isNull(storedFiles.deletedAt)),
    );
  return Number(row?.bytes ?? 0);
}

/**
 * Bytes HQ keeps in R2, for the warning when it's nearly full. Those of
 * messages have no record here: the messages service counts them itself.
 */
export async function getStorageUsed(db: Database): Promise<number> {
  const { usedBytes } = await messagesSpace(db);
  return (await getRecordedBytes(db)) + (usedBytes ?? 0);
}
