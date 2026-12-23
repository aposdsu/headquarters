import { randomUUID } from "node:crypto";
import { and, eq, isNull, like, type SQL } from "drizzle-orm";
import { z } from "zod";
import { refusal, UPLOAD_TYPES } from "../../lib/uploads.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { admins, eventChairs, events, storedFiles } from "../db/schema.ts";
import { canCloseEvent } from "../closing.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { objectSize, signDownload, signUpload } from "../storage/client.ts";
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

export const deleteFile = defineAction({
  name: "files.delete",
  input: z.object({
    fileId: z.uuid(),
    reason: z.string().trim().min(1).max(200),
  }),
  // The uploader or an admin. Screens that delete a file someone else added
  // (an organiser removing an event file) call removeStoredFileAfterCommit
  // from their own action, under their own permission.
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const [file] = await tx
      .select()
      .from(storedFiles)
      .where(
        and(eq(storedFiles.id, input.fileId), isNull(storedFiles.deletedAt)),
      )
      .for("update");
    if (!file) throw new NotFound("That file");
    if (file.uploadedBy !== actor.memberId && !(await isAdmin(tx, actor))) {
      throw new NotFound("That file");
    }
    await removeStoredFileAfterCommit(tx, file, actor.memberId, input.reason);
    return { fileId: file.id, kind: file.kind };
  },
  audit: (_input, file) => ({
    summary: "Deleted a stored file",
    recordType: "stored_file",
    recordId: file.fileId,
    recordName: file.kind,
  }),
});

async function isAdmin(db: Database, actor: Actor): Promise<boolean> {
  const [row] = await db
    .select({ memberId: admins.memberId })
    .from(admins)
    .where(eq(admins.memberId, actor.memberId));
  return !!row;
}

/**
 * A link that opens a stored file for an hour. A read, so it isn't an action
 * and writes no audit entry, but it answers in the same shape.
 */
export async function getDownloadLink(
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<ActionResult<{ url: string }>> {
  return linkTo(db, actor, raw);
}

/** The same for a file sent with this task's form; any other isn't found. */
export async function getTaskFileLink(
  db: Database,
  actor: Actor | null,
  taskId: string,
  raw: unknown,
): Promise<ActionResult<{ url: string }>> {
  if (!z.uuid().safeParse(taskId).success) {
    return { ok: false, error: "not-found" };
  }
  return linkTo(
    db,
    actor,
    raw,
    and(
      eq(storedFiles.kind, "task-upload"),
      // It belongs to the task and the member who sent it.
      like(storedFiles.belongsToId, `${taskId.toLowerCase()}:%`),
    ),
  );
}

async function linkTo(
  db: Database,
  actor: Actor | null,
  raw: unknown,
  only?: SQL,
): Promise<ActionResult<{ url: string }>> {
  if (!actor) return { ok: false, error: "not-signed-in" };
  const parsed = fileId.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid-input",
      fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<
        string,
        string[]
      >,
    };
  }
  const [file] = await db
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.id, parsed.data.fileId),
        isNull(storedFiles.deletedAt),
        only,
      ),
    );
  if (!file || !(await canSee(db, actor, file))) {
    return { ok: false, error: "not-found" };
  }
  return { ok: true, data: { url: await signDownload(file.bucket, file.key) } };
}

async function closesEvent(db: Database, memberId: string, eventId: string) {
  const [event] = await db
    .select({ organiserId: events.organiserMemberId })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return false;
  const chairs = await db
    .select({ memberId: eventChairs.memberId })
    .from(eventChairs)
    .where(eq(eventChairs.eventId, eventId));
  return canCloseEvent(await loadAccess(db, memberId), {
    organiserId: event.organiserId,
    chairIds: chairs.map((c) => c.memberId),
  });
}

/** What shows to every member all over HQ, so any of them may open it. */
const OPEN_KINDS: readonly string[] = ["profile-photo", "store-photo", "logo"];

// Who can open what: the open kinds for everyone, and any other kind only for
// its uploader, unless it says otherwise here. A page that shows one to more
// people (an event's files, an announcement's image) checks who they are and
// signs its own link.
async function canSee(
  db: Database,
  actor: Actor,
  file: {
    kind: string;
    uploadedBy: string | null;
    belongsToId: string | null;
  },
): Promise<boolean> {
  // Only HQ makes these, and they have addresses of their own.
  if (file.kind === "blog-public") return false;
  if (OPEN_KINDS.includes(file.kind)) return true;
  if (file.uploadedBy === actor.memberId) return true;
  // A check-in photo is also for whoever can close its event.
  if (file.kind === "check-in-photo") {
    return (
      (await isAdmin(db, actor)) ||
      (!!file.belongsToId &&
        (await closesEvent(db, actor.memberId, file.belongsToId)))
    );
  }
  // A task upload is also for whoever approves form answers.
  if (file.kind === "task-upload") {
    return can(await loadAccess(db, actor.memberId), "approve-form-answers");
  }
  return false;
}
