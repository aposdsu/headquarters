import { randomUUID } from "node:crypto";
import { and, eq, isNull, like } from "drizzle-orm";
import { z } from "zod";
import { refusal, UPLOAD_TYPES } from "../../lib/uploads.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { objectSize, signDownload, signUpload } from "../storage/client.ts";
import { canBeUnused, isInUse } from "../storage/in-use.ts";
import {
  getUploadSettings,
  isImageOnly,
  removeStoredFileAfterCommit,
  STORED_FILE_KINDS,
} from "../storage/files.ts";
import {
  defineAction,
  NotFound,
  type Action,
  type ActionResult,
  type Actor,
} from "./define.ts";
import { refuseDeleted } from "./not-deleted.ts";

// Uploads straight from the browser to R2, so file bytes never pass through the app's server. The browser asks
// for a link for one file of an exact size and type, PUTs the file, then
// confirms. Screens that use a file (a profile photo, an announcement) bring
// their own actions and permissions; these only move files in and out.

const fileId = z.object({ fileId: z.uuid() });

const uploadInput = z.object({
  // A task's uploads have their own way in, which checks the task, and only
  // HQ itself puts a file in the public blog or keeps a link's picture.
  kind: z
    .enum(STORED_FILE_KINDS)
    .exclude(["blog-public", "link-picture", "task-upload"]),
  contentType: z.enum(UPLOAD_TYPES),
  size: z.int().positive(),
  belongsToType: z.string().trim().min(1).max(40),
  belongsToId: z.uuid(),
});

const taskUploadInput = uploadInput.extend({
  kind: z.literal("task-upload"),
  // The task's id and the member's.
  belongsToId: z.string().refine((id) => {
    const ids = id.split(":");
    return ids.length === 2 && ids.every((x) => z.uuid().safeParse(x).success);
  }),
});

type UploadInput =
  z.output<typeof uploadInput> | z.output<typeof taskUploadInput>;

/**
 * A link to upload one file of an exact size and type, and its record. Files
 * over the system admin's caps are refused like any invalid input, so nobody
 * skips making an image small; videos and other types fail the schema.
 */
function uploadLink(
  schema: z.ZodType<UploadInput>,
): Action<{ fileId: string; url: string }> {
  const sign = defineAction({
    name: "files.request-upload",
    // Anyone signed in can upload; the action that uses the file checks its
    // own permission.
    input: schema,
    permission: "any-member",
    run: async ({ tx, actor, input }) => {
      // It would only be left in storage: a deleted account shows no photo.
      // Checked for the people who can set it: the member and roster managers.
      if (
        input.kind === "profile-photo" &&
        (input.belongsToId === actor.memberId ||
          can(await loadAccess(tx, actor.memberId), "manage-the-roster"))
      ) {
        await refuseDeleted(tx, [input.belongsToId]);
      }
      const id = randomUUID();
      const key = `${input.kind}/${id}`;
      const { url, bucket } = await signUpload(
        key,
        input.size,
        input.contentType,
      );
      await tx.insert(storedFiles).values({
        id,
        key,
        bucket,
        kind: input.kind,
        size: input.size,
        contentType: input.contentType,
        uploadedBy: actor.memberId,
        belongsToType: input.belongsToType,
        belongsToId: input.belongsToId,
      });
      return { fileId: id, url };
    },
    audit: (input, { fileId }) => ({
      summary: "Started an upload",
      recordType: "stored_file",
      recordId: fileId,
      recordName: input.kind,
    }),
  });
  return async (db, actor, raw) => {
    const parsed = actor && schema.safeParse(raw);
    if (parsed?.success) {
      const { kind, contentType, size } = parsed.data;
      const reason = refusal(
        contentType,
        size,
        await getUploadSettings(db),
        isImageOnly(kind),
      );
      if (reason) {
        return {
          ok: false,
          error: "invalid-input",
          fieldErrors: { size: [reason] },
        };
      }
    }
    return sign(db, actor, raw);
  };
}

export const requestUpload = uploadLink(uploadInput);

/** For the action that has checked the task takes a file from this member. */
export const requestTaskUpload = uploadLink(taskUploadInput);

export const confirmUpload = defineAction({
  name: "files.confirm-upload",
  input: fileId,
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const [file] = await tx
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, input.fileId),
          eq(storedFiles.uploadedBy, actor.memberId),
          isNull(storedFiles.deletedAt),
        ),
      )
      .for("update");
    // Only a finished upload of the size that was signed counts.
    if (!file || (await objectSize(file.bucket, file.key)) !== file.size) {
      throw new NotFound("That upload");
    }
    await tx
      .update(storedFiles)
      .set({ confirmedAt: now() })
      .where(eq(storedFiles.id, file.id));
    return { fileId: file.id, kind: file.kind };
  },
  audit: (_input, file) => ({
    summary: "Finished an upload",
    recordType: "stored_file",
    recordId: file.fileId,
    recordName: file.kind,
  }),
});

/**
 * A link that opens a file sent with this task's form for an hour, for the
 * member who sent it and whoever approves form answers. Any other file isn't
 * found: a page that shows one checks who may see it and signs its own link.
 * A read, so it isn't an action and writes no audit entry, but it answers in
 * the same shape.
 */
export async function getTaskFileLink(
  db: Database,
  actor: Actor | null,
  taskId: string,
  sentFileId: string,
): Promise<ActionResult<{ url: string }>> {
  if (!actor) return { ok: false, error: "not-signed-in" };
  const ids = z.object({ taskId: z.uuid(), fileId: z.uuid() });
  const asked = ids.safeParse({ taskId, fileId: sentFileId });
  if (!asked.success) return { ok: false, error: "not-found" };
  const [file] = await db
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.id, asked.data.fileId),
        eq(storedFiles.kind, "task-upload"),
        // It belongs to the task and the member who sent it.
        like(storedFiles.belongsToId, `${asked.data.taskId.toLowerCase()}:%`),
        isNull(storedFiles.deletedAt),
      ),
    );
  const mayOpen =
    file &&
    (file.uploadedBy === actor.memberId ||
      can(await loadAccess(db, actor.memberId), "approve-form-answers"));
  if (!mayOpen) return { ok: false, error: "not-found" };
  return { ok: true, data: { url: await signDownload(file.bucket, file.key) } };
}

/**
 * A member's own upload from a form they've left without saving, deleted at
 * once. A file a saved page, draft or setting uses is left alone, so leaving
 * after a save is safe.
 */
export const discardUpload = defineAction({
  name: "files.discard-upload",
  input: fileId,
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const [file] = await tx
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, input.fileId),
          eq(storedFiles.uploadedBy, actor.memberId),
          isNull(storedFiles.deletedAt),
        ),
      )
      .for("update");
    if (!file) throw new NotFound("That upload");
    if (!canBeUnused(file.kind) || (await isInUse(tx, file))) {
      return { fileId: file.id, kind: file.kind, deleted: false };
    }
    await removeStoredFileAfterCommit(
      tx,
      file,
      actor.memberId,
      "Upload left without saving",
    );
    return { fileId: file.id, kind: file.kind, deleted: true };
  },
  audit: (_input, file) =>
    file.deleted
      ? {
          summary: "Deleted an upload left without saving",
          recordType: "stored_file",
          recordId: file.fileId,
          recordName: file.kind,
        }
      : null,
});
