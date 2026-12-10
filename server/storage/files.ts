import { eq } from "drizzle-orm";
import { UPLOAD_DEFAULTS, type UploadSettings } from "../../lib/uploads.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";
import { deleteObject } from "./client.ts";

// The stored_files record is the only way HQ adds or deletes an object in R2
// (docs/adr/0002 › Every stored file has a record).

/** What a stored file is, from docs/adr/0002. */
export const STORED_FILE_KINDS = [
  "profile-photo",
  "announcement-image",
  "description-image",
  "event-file",
  "check-in-photo",
  "task-upload",
  "store-photo",
  "logo",
  "backup",
] as const;

export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

/** The system admin's upload settings. */
export async function getUploadSettings(): Promise<UploadSettings> {
  // ponytail: the defaults until the system admin's settings page stores
  // its own values; read them here then, so every caller picks them up.
  return UPLOAD_DEFAULTS;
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
