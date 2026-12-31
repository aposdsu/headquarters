import { eq, inArray, sql } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { imageIds } from "../blog/fields.ts";
import { POST_OWNER } from "../blog/public-images.ts";
import {
  backups,
  blogPosts,
  eventFiles,
  events,
  members,
  sharedFiles,
  storedFiles,
  tasks,
  taskSubmissions,
  unrecordedFiles,
} from "../db/schema.ts";
import {
  FORMER_MEMBER,
  loadMemberNames,
  loadNamesOrFormer,
} from "../members/name.ts";
import { fileAnswersOf, type Answers } from "../task-form-model.ts";
import { TASK_SUBMISSION } from "../task-uploads.ts";
import { getStorageUsed } from "./check.ts";
import {
  STORED_FILE_KINDS,
  SYSTEM_ADMIN_DELETE_REASON,
  SYSTEM_ADMIN_UPLOAD,
} from "./files.ts";
import { allIn } from "../in-turn.ts";

// Everything HQ keeps in R2, for the system admin's Stored files page: each
// stored file with what it belongs to and whether that still uses it, the
// keys the daily check found with no record, and the nightly backups.

export type StoredFileStatus =
  "in-use" | "not-in-use" | "no-record" | "deleted";

export type StoredFileRow = {
  /** The stored file's id, "unrecorded:<key>" or "backup:<key>". */
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  /** Where it's used, or null when what it belonged to is gone. */
  belongsTo: { label: string; href: string | null } | null;
  /** Null when HQ doesn't know it (a backup, or a key with no record). */
  size: number | null;
  uploadedAt: Date | null;
  uploadedBy: string | null;
  status: StoredFileStatus;
  /** Why it can't be deleted here, or null when it can. */
  locked: null | "profile-photo" | "logo" | "blog-public" | "backup";
  deletedAt: Date | null;
  /** "the system admin", the member's name, or "HQ" for a timed rule. */
  deletedBy: string | null;
};

export type StoredFilesView = {
  usedBytes: number;
  byKind: {
    kind: string;
    label: string;
    count: number;
    bytes: number | null;
  }[];
  files: StoredFileRow[];
};

// Each kind's name in the By kind box, and in a row's Kind column.
export const KIND_LABELS: Record<string, { many: string; one: string }> = {
  "profile-photo": { many: "Profile photos", one: "Profile photo" },
  "announcement-image": {
    many: "Announcement images",
    one: "Announcement image",
  },
  "description-image": {
    many: "Images in descriptions",
    one: "Image in a description",
  },
  "event-file": { many: "Event files", one: "Event file" },
  "check-in-photo": { many: "Check-in photos", one: "Check-in photo" },
  "task-upload": { many: "Task uploads", one: "Task upload" },
  "store-photo": { many: "Store photos", one: "Store photo" },
  // Placeholder copy, not yet worded by the designer.
  "file-thumbnail": {
    many: "Shared file pictures",
    one: "Shared file picture",
  },
  // Placeholder copy, not yet worded by the designer.
  "blog-image": { many: "Blog images", one: "Blog image" },
  "blog-public": { many: "Public blog files", one: "Public blog file" },
  // Placeholder copy, not yet worded by the designer.
  "link-picture": { many: "Link pictures", one: "Link picture" },
  logo: { many: "Logo", one: "Logo" },
  backup: { many: "Backups", one: "Backup" },
  // Placeholder copy, not yet worded by the designer.
  unknown: { many: "No record", one: "Unknown" },
};

/** Kinds that are the uploader's own, not something done for the chapter. */
const OWN_FILES = new Set([
  "profile-photo",
  "check-in-photo",
  "task-upload",
  "blog-image",
]);

const KIND_ORDER = [...STORED_FILE_KINDS, "backup"];

const label = (kind: string) => KIND_LABELS[kind] ?? KIND_LABELS.unknown!;

/** Everything in R2 as the Stored files page lists it. */
export async function listStoredFiles(
  db: Database,
  { deleted = false }: { deleted?: boolean } = {},
): Promise<StoredFilesView> {
  const [files, unrecorded, nightly, settings, usedBytes] = await allIn(db, [
    async () => db.select().from(storedFiles),
    async () => db.select().from(unrecordedFiles),
    async () => db.select().from(backups),
    async () => getChapterSettings(db),
    async () => getStorageUsed(db),
  ]);

  const eventIds = files
    .filter((f) => f.belongsToType === "event")
    .map((f) => f.belongsToId);
  const memberIds = files
    .filter((f) => f.belongsToType.startsWith("member-photo-"))
    .map((f) => f.belongsToId);
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const sharedIds = files
    .filter((f) => f.belongsToType === "shared-file")
    .map((f) => f.belongsToId);
  const taskIds = files
    .filter((f) => f.belongsToType === TASK_SUBMISSION)
    .map((f) => f.belongsToId.split(":")[0]!);
  const blogRows = files.some((f) => f.belongsToType === POST_OWNER)
    ? await db.select().from(blogPosts)
    : [];
  const postsById = new Map(blogRows.map((p) => [p.id, p]));
  const people = files
    .flatMap((f) => [
      f.uploadedBy,
      f.deletedBy,
      f.belongsToId,
      ...(f.belongsToType === TASK_SUBMISSION
        ? [f.belongsToId.split(":")[1]]
        : []),
    ])
    .filter((id): id is string => !!id && uuid.test(id));
  const orFormer = await loadNamesOrFormer(db, people);
  const [eventRows, attached, memberRows, uploaders, sharedRows, sentRows] =
    await allIn(db, [
      async () =>
        eventIds.length
          ? db
              .select({
                id: events.id,
                title: events.title,
                startsAt: events.startsAt,
                description: events.description,
              })
              .from(events)
              .where(
                inArray(
                  events.id,
                  [...new Set(eventIds)].filter((id) => uuid.test(id)),
                ),
              )
          : [],
      async () =>
        files.some((f) => f.kind === "event-file")
          ? db
              .select({
                storedFileId: eventFiles.storedFileId,
                name: eventFiles.name,
              })
              .from(eventFiles)
          : [],
      async () =>
        memberIds.length
          ? db
              .select({ id: members.id })
              .from(members)
              .where(
                inArray(
                  members.id,
                  [...new Set(memberIds)].filter((id) => uuid.test(id)),
                ),
              )
          : [],
      async () => loadMemberNames(db, people),
      async () =>
        sharedIds.length
          ? db
              .select({
                id: sharedFiles.id,
                name: sharedFiles.name,
                slug: sharedFiles.slug,
                thumbnailFileId: sharedFiles.thumbnailFileId,
              })
              .from(sharedFiles)
              .where(
                inArray(
                  sharedFiles.id,
                  [...new Set(sharedIds)].filter((id) => uuid.test(id)),
                ),
              )
          : [],
      async () =>
        taskIds.length
          ? db
              .select({
                taskId: tasks.id,
                title: tasks.title,
                memberId: taskSubmissions.memberId,
                answers: taskSubmissions.answers,
              })
              .from(tasks)
              .leftJoin(taskSubmissions, eq(taskSubmissions.taskId, tasks.id))
              // As text, so one odd id can't fail the whole list.
              .where(inArray(sql`${tasks.id}::text`, [...new Set(taskIds)]))
          : [],
    ]);
  const sharedById = new Map(sharedRows.map((r) => [r.id, r]));
  const eventsById = new Map(eventRows.map((e) => [e.id, e]));
  const attachedNames = new Map(
    attached.flatMap((a) =>
      a.storedFileId ? [[a.storedFileId, a.name] as const] : [],
    ),
  );
  const taskTitles = new Map(sentRows.map((r) => [r.taskId, r.title]));
  // The name each file has in the answers that hold it.
  const answerNames = new Map(
    sentRows.flatMap((r) =>
      fileAnswersOf((r.answers ?? {}) as Answers).map(
        (f) => [f.fileId, f.name] as const,
      ),
    ),
  );
  const memberExists = new Set(memberRows.map((m) => m.id));
  const nameOf = (id: string | null) =>
    id ? (uploaders.get(id)?.name ?? null) : null;

  // Whoever added a file to an event or for the chapter is part of its record.
  // Who a deleted account's own files were from isn't.
  const uploaderOf = (f: (typeof files)[number]) =>
    OWN_FILES.has(f.kind) && f.uploadedBy
      ? (orFormer.get(f.uploadedBy)?.name ?? null)
      : nameOf(f.uploadedBy);

  const rows: StoredFileRow[] = [];
  for (const f of files) {
    if (f.deletedAt && !deleted) continue;
    let belongsTo: StoredFileRow["belongsTo"] = null;
    let inUse = false;
    let locked: StoredFileRow["locked"] = null;
    const event =
      f.belongsToType === "event" ? eventsById.get(f.belongsToId) : undefined;
    if (event) {
      belongsTo = {
        label: `${event.title}, ${formatChapterTime(event.startsAt, settings.timeZone, "EEE, MMM d")}`,
        href: `/events/${event.id}`,
      };
      inUse =
        f.kind === "event-file"
          ? attachedNames.has(f.id)
          : event.description.includes(`data-file-id="${f.id}"`);
    } else if (f.belongsToType.startsWith("member-photo-")) {
      if (memberExists.has(f.belongsToId)) {
        const name = orFormer.get(f.belongsToId)?.name;
        belongsTo = {
          label: `${name}'s profile`,
          href: name === FORMER_MEMBER ? null : `/members/${f.belongsToId}`,
        };
        inUse = f.kind === "profile-photo" && !!f.confirmedAt;
        if (inUse) locked = "profile-photo";
      }
    } else if (f.belongsToType === "shared-file") {
      const shared = sharedById.get(f.belongsToId);
      if (shared) {
        belongsTo = {
          label: shared.name,
          href: `/files?file=${shared.slug ?? shared.id}`,
        };
        inUse = shared.thumbnailFileId === f.id;
      }
    } else if (f.belongsToType === TASK_SUBMISSION) {
      const [taskId = "", memberId = ""] = f.belongsToId.split(":");
      const title = taskTitles.get(taskId);
      if (title) {
        const sender = orFormer.get(memberId)?.name;
        belongsTo = {
          label: sender ? `${title}, ${sender}` : title,
          href: `/tasks/${taskId}/members`,
        };
        inUse = answerNames.has(f.id);
      }
    } else if (f.belongsToType === POST_OWNER) {
      const post = postsById.get(f.belongsToId);
      if (post) {
        belongsTo = {
          // A draft's title is its author's alone.
          // Placeholder copy, not yet worded by the designer.
          label: post.state === "published" ? post.title : "A blog draft",
          href: post.state === "published" ? `/blog/${post.id}` : null,
        };
        const fields = [post, ...(post.pendingEdit ? [post.pendingEdit] : [])];
        inUse =
          f.kind === "blog-public" ||
          fields.some((p) => imageIds(p).includes(f.id));
        if (f.kind === "blog-public") locked = "blog-public";
      }
    } else if (f.belongsToType === "blog") {
      // The RSS feed and the list of public posts.
      belongsTo = { label: "Blog", href: "/settings/chapter/blog" };
      inUse = true;
      locked = "blog-public";
    } else if (f.belongsToType === "link-preview") {
      belongsTo = { label: new URL(f.belongsToId).hostname, href: null };
      inUse = true;
    } else if (f.belongsToType === "chapter-settings") {
      belongsTo = {
        label: "Settings",
        href: "/settings/chapter/general",
      };
      inUse = f.kind === "logo" && settings.logoFileKey === f.key;
      if (inUse) locked = "logo";
    } else if (f.belongsToType === SYSTEM_ADMIN_UPLOAD) {
      // A logo a system admin uploaded in Name and logo.
      belongsTo = {
        label: "Name and logo",
        href: "/system/settings/name-and-logo",
      };
      inUse = f.kind === "logo" && settings.logoFileKey === f.key;
      if (inUse) locked = "logo";
    }
    if (f.deletedAt || !f.confirmedAt) {
      inUse = false;
      locked = null;
    }
    rows.push({
      id: f.id,
      name:
        attachedNames.get(f.id) ?? answerNames.get(f.id) ?? label(f.kind).one,
      kind: f.kind,
      kindLabel: label(f.kind).one,
      belongsTo,
      size: f.size,
      uploadedAt: f.createdAt,
      uploadedBy: uploaderOf(f),
      status: f.deletedAt ? "deleted" : inUse ? "in-use" : "not-in-use",
      locked,
      deletedAt: f.deletedAt,
      deletedBy: f.deletedAt
        ? f.deleteReason === SYSTEM_ADMIN_DELETE_REASON
          ? "the system admin"
          : (nameOf(f.deletedBy) ?? "the app")
        : null,
    });
  }
  for (const u of unrecorded) {
    rows.push({
      id: `unrecorded:${u.key}`,
      name: u.key,
      kind: "unknown",
      kindLabel: label("unknown").one,
      belongsTo: null,
      size: null,
      uploadedAt: null,
      uploadedBy: null,
      status: "no-record",
      locked: null,
      deletedAt: null,
      deletedBy: null,
    });
  }
  for (const b of nightly) {
    rows.push({
      id: `backup:${b.objectKey}`,
      name: b.objectKey,
      kind: "backup",
      kindLabel: label("backup").one,
      // Placeholder copy, not yet worded by the designer.
      belongsTo: { label: "Nightly backups", href: null },
      size: null,
      uploadedAt: b.finishedAt,
      uploadedBy: null,
      status: "in-use",
      locked: "backup",
      deletedAt: null,
      deletedBy: null,
    });
  }

  const live = rows.filter((r) => r.status !== "deleted");
  const byKind = KIND_ORDER.map((kind) => {
    const of = live.filter((r) => r.kind === kind);
    return {
      kind,
      label: label(kind).many,
      count: of.length,
      bytes:
        kind === "backup" ? null : of.reduce((s, r) => s + (r.size ?? 0), 0),
    };
  });
  if (unrecorded.length) {
    byKind.push({
      kind: "unknown",
      label: label("unknown").many,
      count: unrecorded.length,
      bytes: null,
    });
  }
  return { usedBytes, byKind, files: rows };
}
