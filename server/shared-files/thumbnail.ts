import { eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import { sharedFiles, storedFiles } from "../db/schema.ts";
import type { Handler } from "../jobs/outbox.ts";
import { readUrl } from "../links/reader.ts";
import { deleteObject, putObject } from "../storage/client.ts";
import { firstPagePicture } from "./pdf-picture.ts";

/** The outbox row that makes HQ's picture of a PDF's first page. */
export const FILE_THUMBNAIL_KIND = "shared-file-thumbnail";

/** A PDF bigger than this gets the kind's icon instead of a picture. */
const MAX_PDF_BYTES = 20 * 1024 * 1024;

/**
 * Reads a shared PDF kept outside Drive, as a stranger's browser would, draws
 * its first page and keeps the picture. A PDF HQ can't read or draw is left
 * with the icon; only a link that didn't answer is tried again.
 */
export const makeFileThumbnail: Handler = async ({ payload, step, db }) => {
  const { fileId } = z.object({ fileId: z.uuid() }).parse(payload);
  const [file] = await db
    .select({
      id: sharedFiles.id,
      url: sharedFiles.url,
      kind: sharedFiles.kind,
      driveFileId: sharedFiles.driveFileId,
      thumbnailFileId: sharedFiles.thumbnailFileId,
      unavailableAt: sharedFiles.unavailableAt,
      addedByMemberId: sharedFiles.addedByMemberId,
    })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, fileId));
  // Removed since, already pictured, not a PDF, in Drive (Google's thumbnail
  // is used), or known not to open: nothing to do.
  if (
    !file ||
    file.thumbnailFileId ||
    file.kind !== "pdf" ||
    file.driveFileId ||
    file.unavailableAt
  ) {
    return;
  }

  await step("picture", async () => {
    const read = await readUrl(file.url, {
      want: "pdf",
      maxBytes: MAX_PDF_BYTES,
    });
    if (!read.ok) {
      if (read.reason === "timeout" || read.reason === "unreachable") {
        throw new Error(`The PDF didn't answer (${read.reason}).`);
      }
      return;
    }
    const picture = await firstPagePicture(read.body);
    if (!picture) return;

    const key = `shared-file-pictures/${file.id}.png`;
    const { bucket } = await putObject(key, picture, "image/png");
    const kept = await db.transaction(async (tx) => {
      // The file may have been removed while its picture was drawn.
      const [still] = await tx
        .select({ id: sharedFiles.id })
        .from(sharedFiles)
        .where(eq(sharedFiles.id, file.id))
        .for("update");
      if (!still) return false;
      const [row] = await tx
        .insert(storedFiles)
        .values({
          key,
          bucket,
          kind: "file-thumbnail",
          size: picture.length,
          contentType: "image/png",
          uploadedBy: file.addedByMemberId,
          confirmedAt: now(),
          belongsToType: "shared-file",
          belongsToId: file.id,
        })
        .onConflictDoUpdate({
          target: storedFiles.key,
          set: { size: picture.length, confirmedAt: now() },
        })
        .returning({ id: storedFiles.id });
      await tx
        .update(sharedFiles)
        .set({ thumbnailFileId: row!.id })
        .where(eq(sharedFiles.id, file.id));
      return true;
    });
    if (!kept) await deleteObject(bucket, key);
  });
};
