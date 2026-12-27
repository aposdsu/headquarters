import { inArray } from "drizzle-orm";
import { z } from "zod";
import { forgetImages } from "../blog/remove.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import {
  eventFiles,
  members,
  storedFiles,
  unrecordedFiles,
} from "../db/schema.ts";
import { deleteObject } from "../storage/client.ts";
import {
  removeStoredFileAfterCommit,
  SYSTEM_ADMIN_DELETE_REASON,
} from "../storage/files.ts";
import { KIND_LABELS } from "../storage/listing.ts";
import type { Database } from "../db/index.ts";
import {
  defineSystemAction,
  InvalidInput,
  type ActionResult,
} from "./define.ts";

// The system admin clears storage from the Stored files page. Every file
// goes through its record, which stays, marked deleted; a profile photo in
// use and the chapter's logo are never deleted here, and backups aren't
// stored files at all, so they can't be named.

/** At most this many in one go, so the deletion's transaction stays short. */
const MAX_FILES = 200;

const deleteRecords = defineSystemAction({
  name: "storage.delete-files",
  input: z
    .object({
      fileIds: z.array(z.uuid()).default([]),
      // Keys the daily check found in R2 with no record.
      keys: z.array(z.string().min(1).max(500)).default([]),
    })
    // Placeholder copy, not yet worded by the designer.
    .refine((v) => v.fileIds.length + v.keys.length > 0, {
      message: "Choose a file to delete.",
    })
    .refine((v) => v.fileIds.length + v.keys.length <= MAX_FILES, {
      message: `Delete at most ${MAX_FILES} files at a time.`,
    }),
  run: async ({ tx, input }) => {
    const ids = [...new Set(input.fileIds)];
    const files = ids.length
      ? await tx
          .select()
          .from(storedFiles)
          .where(inArray(storedFiles.id, ids))
          .for("update")
      : [];
    // Placeholder copy, not yet worded by the designer.
    const gone = "Some of these files were already deleted. Reload the page.";
    if (files.length !== ids.length || files.some((f) => f.deletedAt)) {
      throw new InvalidInput("fileIds", gone);
    }

    const { logoFileKey } = await getChapterSettings(tx);
    const photoOwners = files
      .filter((f) => f.kind === "profile-photo" && f.confirmedAt)
      .map((f) => f.belongsToId);
    const owners = new Set(
      photoOwners.length
        ? (
            await tx
              .select({ id: members.id })
              .from(members)
              .where(
                inArray(
                  members.id,
                  photoOwners.filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
                ),
              )
          ).map((m) => m.id)
        : [],
    );
    for (const f of files) {
      if (
        f.kind === "profile-photo" &&
        f.confirmedAt &&
        owners.has(f.belongsToId)
      ) {
        throw new InvalidInput("fileIds", "Remove it from the profile.");
      }
      if (f.kind === "logo" && f.key === logoFileKey) {
        throw new InvalidInput("fileIds", "Change it in Settings.");
      }
    }

    const attached = ids.length
      ? await tx
          .select({ id: eventFiles.storedFileId, name: eventFiles.name })
          .from(eventFiles)
          .where(inArray(eventFiles.storedFileId, ids))
      : [];
    const names = new Map(
      attached.flatMap((r) => (r.id ? [[r.id, r.name] as const] : [])),
    );
    const keys = [...new Set(input.keys)];
    const unrecorded = keys.length
      ? await tx
          .select()
          .from(unrecordedFiles)
          .where(inArray(unrecordedFiles.key, keys))
          .for("update")
      : [];
    if (unrecorded.length !== keys.length) {
      throw new InvalidInput("keys", gone);
    }

    // Every refusal is above this line: from here nothing is refused, and no
    // object leaves R2 until the records say so and the change has committed.
    const deleted: { id: string; name: string }[] = [];
    const objects: { bucket: string; key: string }[] = [];
    let bytes = 0;
    for (const f of files) {
      await removeStoredFileAfterCommit(
        tx,
        f,
        null,
        SYSTEM_ADMIN_DELETE_REASON,
      );
      deleted.push({
        id: f.id,
        name: names.get(f.id) ?? KIND_LABELS[f.kind]?.one ?? f.kind,
      });
      objects.push({ bucket: f.bucket, key: f.key });
      bytes += f.size;
    }
    if (keys.length) {
      await tx
        .delete(unrecordedFiles)
        .where(inArray(unrecordedFiles.key, keys));
    }
    for (const row of unrecorded) {
      deleted.push({ id: `unrecorded:${row.key}`, name: row.key });
      objects.push({ bucket: row.bucket, key: row.key });
    }
    await forgetImages(tx, files);
    return { count: deleted.length, bytes, deleted, objects };
  },
  audit: (_input, { deleted }) =>
    deleted.map((file) => ({
      summary: "Deleted a stored file to save space",
      recordType: file.id.startsWith("unrecorded:")
        ? "unrecorded_file"
        : "stored_file",
      recordId: file.id,
      recordName: file.name,
    })),
});

/** R2 deletes run this many at a time, so a batch finishes quickly. */
const AT_ONCE = 10;

/**
 * Deletes stored files and keys with no record. The records change in one
 * transaction; once it has committed, the objects are deleted at once, so the
 * space frees straight away. A stored file's object is also queued for
 * deletion with the change, so one R2 refused now still goes later; a key
 * with no record that R2 refused is found again by the daily check.
 */
export async function deleteStoredFiles(
  db: Database,
  raw: unknown,
  /** Which system admin, by the name the audit log records. */
  by?: string,
): Promise<ActionResult<{ count: number; bytes: number }>> {
  const result = await deleteRecords(db, raw, { by });
  if (!result.ok) return result;
  const { objects, count, bytes } = result.data;
  for (let i = 0; i < objects.length; i += AT_ONCE) {
    await Promise.allSettled(
      objects.slice(i, i + AT_ONCE).map((o) => deleteObject(o.bucket, o.key)),
    );
  }
  return { ok: true, data: { count, bytes } };
}
