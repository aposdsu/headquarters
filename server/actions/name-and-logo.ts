import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { refusal } from "../../lib/uploads.ts";
import {
  CHAPTER_SETTING_LABELS,
  chapterSettingsSchema,
  getChapterSettings,
} from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";
import { queueSettings } from "../messages/queue.ts";
import { objectSize, signUpload } from "../storage/client.ts";
import { getUploadSettings, SYSTEM_ADMIN_UPLOAD } from "../storage/files.ts";
import {
  replaceChapterLogo,
  writeChapterSettings,
  type Entries,
} from "./chapter-settings.ts";
import { defineSystemAction, InvalidInput } from "./define.ts";

// The system admin's Name and logo: the same saved name, color and logo as
// the chapter's Settings › General. The system admin is no member, so their
// logo uploads have no uploader; each belongs to the system admin who started
// it, and only they can save it. The Settings page's Server Actions check the
// visit is a system admin's and pass their id.

/** A link to upload one logo of an exact size, and its record. */
export const startSystemLogoUpload = defineSystemAction({
  name: "system.logo-upload",
  input: z.object({ size: z.int().positive(), systemAdminId: z.string() }),
  run: async ({ tx, input }) => {
    const reason = refusal(
      "image/png",
      input.size,
      await getUploadSettings(tx),
      true,
    );
    if (reason) throw new InvalidInput("size", reason);
    const id = randomUUID();
    const key = `logo/${id}`;
    const { url, bucket } = await signUpload(key, input.size, "image/png");
    await tx.insert(storedFiles).values({
      id,
      key,
      bucket,
      kind: "logo",
      size: input.size,
      contentType: "image/png",
      uploadedBy: null,
      belongsToType: SYSTEM_ADMIN_UPLOAD,
      belongsToId: input.systemAdminId,
    });
    return { fileId: id, url };
  },
  audit: (_input, { fileId }) => ({
    summary: "Started an upload",
    recordType: "stored_file",
    recordId: fileId,
    recordName: "logo",
  }),
});

/**
 * Saves the app's name and color, and the logo when it changed (`logoFileId`
 * is a new upload of this system admin's, or null to remove the logo). One
 * transaction, so a refused logo leaves nothing saved.
 */
export const saveNameAndLogo = defineSystemAction({
  name: "system.name-and-logo",
  input: z.object({
    appName: chapterSettingsSchema.shape.appName,
    color: chapterSettingsSchema.shape.color,
    logoFileId: z.uuid().nullable().optional(),
    systemAdminId: z.string(),
  }),
  run: async ({ tx, input }) => {
    const before = await getChapterSettings(tx);
    const entries: Entries = [];
    if (input.appName !== before.appName) {
      entries.push(["appName", input.appName]);
    }
    if (input.color !== before.color) entries.push(["color", input.color]);
    if (entries.length) await writeChapterSettings(tx, entries);
    if (entries.some(([name]) => name === "appName")) await queueSettings(tx);
    const changed: string[] = entries.map(([n]) => CHAPTER_SETTING_LABELS[n]);
    if (input.logoFileId !== undefined) {
      await replaceChapterLogo(
        tx,
        input.logoFileId === null
          ? null
          : await confirmed(tx, input.logoFileId, input),
        null,
      );
      changed.push(CHAPTER_SETTING_LABELS.logoFileKey);
    }
    return changed;
  },
  // What changed, never the values.
  audit: (_input, changed) =>
    changed.length
      ? {
          summary: `Changed the chapter's ${changed.join(", ")}`,
          recordType: "chapter-settings",
          recordId: "chapter",
          recordName: "Chapter settings",
        }
      : [],
});

/**
 * This system admin's finished logo upload, now confirmed, or undefined when
 * there's none of the size that was signed.
 */
async function confirmed(
  tx: Database,
  fileId: string,
  { systemAdminId }: { systemAdminId: string },
) {
  const [file] = await tx
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.id, fileId),
        eq(storedFiles.kind, "logo"),
        isNull(storedFiles.uploadedBy),
        eq(storedFiles.belongsToType, SYSTEM_ADMIN_UPLOAD),
        eq(storedFiles.belongsToId, systemAdminId),
        isNull(storedFiles.deletedAt),
      ),
    )
    .for("update");
  if (!file || (await objectSize(file.bucket, file.key)) !== file.size) {
    return undefined;
  }
  const confirmedAt = now();
  await tx
    .update(storedFiles)
    .set({ confirmedAt })
    .where(eq(storedFiles.id, file.id));
  return { ...file, confirmedAt };
}
