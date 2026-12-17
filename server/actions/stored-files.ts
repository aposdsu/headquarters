import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import {
  eventFiles,
  members,
  storedFiles,
  unrecordedFiles,
} from "../db/schema.ts";
import { deleteObject } from "../storage/client.ts";
import {
  removeStoredFile,
  SYSTEM_ADMIN_DELETE_REASON,
} from "../storage/files.ts";
import { KIND_LABELS } from "../storage/listing.ts";
import { defineSystemAction, InvalidInput } from "./define.ts";

// The system admin clears storage from the Stored files page. Every file
// goes through its record, which stays, marked deleted; a profile photo in
// use and the chapter's logo are never deleted here, and backups aren't
// stored files at all, so they can't be named.

/** At most this many in one go, so the deletion's transaction stays short. */
const MAX_FILES = 200;

export const deleteStoredFiles = defineSystemAction({
  name: "storage.delete-files",
  input: z
    .object({
      fileIds: z.array(z.uuid()).max(MAX_FILES).default([]),
      // Keys the daily check found in R2 with no record.
      keys: z.array(z.string().min(1).max(500)).max(MAX_FILES).default([]),
    })
    .refine((v) => v.fileIds.length + v.keys.length > 0, {
      message: "Choose a file to delete.",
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
        throw new InvalidInput("fileIds", "Change it in Chapter settings.");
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
    const deleted: { id: string; name: string }[] = [];
    let bytes = 0;
    for (const f of files) {
      await removeStoredFile(tx, f, null, SYSTEM_ADMIN_DELETE_REASON);
      deleted.push({
        id: f.id,
        name: names.get(f.id) ?? KIND_LABELS[f.kind]?.one ?? f.kind,
      });
      bytes += f.size;
    }

    for (const key of new Set(input.keys)) {
      const [row] = await tx
        .select()
        .from(unrecordedFiles)
        .where(eq(unrecordedFiles.key, key))
        .for("update");
      if (!row) throw new InvalidInput("keys", gone);
      await tx.delete(unrecordedFiles).where(eq(unrecordedFiles.key, key));
      await deleteObject(row.bucket, row.key);
      deleted.push({ id: `unrecorded:${key}`, name: key });
    }
    return { count: deleted.length, bytes, deleted };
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
