import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { UPLOAD_DEFAULTS, type UploadSettings } from "../../lib/uploads.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings, storedFiles } from "../db/schema.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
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
  "file-thumbnail",
  // A blog post's cover, sharing image or an image in it, as uploaded.
  "blog-image",
  // The blog's files anyone can open: copies of public posts' images, the RSS
  // feed and the list of public posts. Only HQ makes them.
  "blog-public",
  // The copy of a picture a link's preview shows. Only HQ makes them.
  "link-picture",
] as const;

/**
 * What a system admin's logo upload belongs to, with their id: a system admin
 * is no member, so the upload has no member uploader.
 */
export const SYSTEM_ADMIN_UPLOAD = "system-admin";

export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

/** The kinds that can be a PDF. Every other upload is an image. */
const TAKES_DOCUMENTS: StoredFileKind[] = ["event-file", "task-upload"];

export const isImageOnly = (kind: StoredFileKind) =>
  !TAKES_DOCUMENTS.includes(kind);

/** The reason kept on a file the system admin deleted from Stored files. */
export const SYSTEM_ADMIN_DELETE_REASON =
  "Deleted by the system admin to save space";

const UPLOAD_SETTINGS = "uploadSettings";

/**
 * What uploads use: the app's own image sizes and qualities, and the
 * document size the system admin chose (the default until one is saved).
 */
export async function getUploadSettings(db: Database): Promise<UploadSettings> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, UPLOAD_SETTINGS));
  const { documentCapBytes } = row ? JSON.parse(row.value) : UPLOAD_DEFAULTS;
  return { ...UPLOAD_DEFAULTS, documentCapBytes };
}

export async function storeDocumentCap(db: Database, documentCapBytes: number) {
  const value = JSON.stringify({ documentCapBytes });
  await db
    .insert(chapterSettings)
    .values({ name: UPLOAD_SETTINGS, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

export type StoredFile = typeof storedFiles.$inferSelect;

/**
 * Deletes a stored file's object now and marks its record deleted, kept with
 * who (null for a timed rule), when and why. Run inside the caller's
 * transaction: the record is marked first, so if R2 refuses, the transaction
 * undoes it. If the transaction fails after this, the record is back and its
 * object is gone, so it's only for a file nobody can open anymore (the daily
 * clean-up, which tries again the next day) or one that mustn't outlive the
 * change (a public copy of an image that is no longer public). Everything else
 * uses `removeStoredFileAfterCommit`. The caller writes the audit log entry.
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

export const DELETE_OBJECT_KIND = "stored-file-delete";

/**
 * Marks a stored file's record deleted, as `removeStoredFile` does, and queues
 * deleting its object once the transaction commits, so a change that isn't
 * saved never leaves a record whose object is gone.
 */
export async function removeStoredFileAfterCommit(
  tx: Database,
  file: StoredFile,
  by: string | null,
  reason: string,
): Promise<void> {
  await tx
    .update(storedFiles)
    .set({ deletedAt: now(), deletedBy: by, deleteReason: reason })
    .where(eq(storedFiles.id, file.id));
  await queueSideEffect(tx, {
    key: `${DELETE_OBJECT_KIND}:${file.id}`,
    kind: DELETE_OBJECT_KIND,
    payload: { fileId: file.id },
  });
}

/** Deletes the object of a stored file whose record is marked deleted. */
export const deleteStoredObject: Handler = async ({ payload, step, db }) => {
  const { fileId } = z.object({ fileId: z.uuid() }).parse(payload);
  const [file] = await db
    .select({ bucket: storedFiles.bucket, key: storedFiles.key })
    .from(storedFiles)
    .where(and(eq(storedFiles.id, fileId), isNotNull(storedFiles.deletedAt)));
  if (!file) return;
  await step("delete", () => deleteObject(file.bucket, file.key));
};
