import { eq } from "drizzle-orm";
import { UPLOAD_DEFAULTS, type UploadSettings } from "../../lib/uploads.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings, storedFiles } from "../db/schema.ts";
import { deleteObject } from "./client.ts";

// The stored_files record is the only way HQ adds or deletes an object in R2,
// so every object can be traced to what it belongs to and who put it there.

/** What a stored file is. */
export const STORED_FILE_KINDS = [
  "profile-photo",
  "announcement-image",
  "description-image",
  "event-file",
  "check-in-photo",
  "task-upload",
  "store-photo",
  "logo",
] as const;

export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

const UPLOAD_SETTINGS = "uploadSettings";

/** The system admin's upload settings, or the defaults until they're saved. */
export async function getUploadSettings(db: Database): Promise<UploadSettings> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, UPLOAD_SETTINGS));
  return row ? JSON.parse(row.value) : UPLOAD_DEFAULTS;
}

export async function storeUploadSettings(
  db: Database,
  settings: UploadSettings,
) {
  const value = JSON.stringify(settings);
  await db
    .insert(chapterSettings)
    .values({ name: UPLOAD_SETTINGS, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

export type StoredFile = typeof storedFiles.$inferSelect;

/**
 * Deletes a stored file's object and marks its record deleted, kept with who
 * (null for a timed rule), when and why. Run inside the caller's transaction:
 * the record is marked first, so if R2 refuses, the transaction undoes it.
 * The caller writes the audit log entry.
 */
export async function removeStoredFile(
  tx: Database,
  file: StoredFile,
  by: string | null,
  reason: string,
): Promise<void> {
  await tx
    .update(storedFiles)
    .set({ deletedAt: now(), deletedBy: by, deleteReason: reason })
    .where(eq(storedFiles.id, file.id));
  await deleteObject(file.bucket, file.key);
}
