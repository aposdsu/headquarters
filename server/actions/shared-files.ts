import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  members,
  sharedFileFolders,
  sharedFiles,
  sharedFileStars,
  storedFiles,
} from "../db/schema.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { loadMemberNames } from "../members/name.ts";
import { sendNotificationToMembers } from "../notifications/send.ts";
import { checkLink, type LinkCheck } from "../shared-files/check.ts";
import { shareWithAnyone } from "../shared-files/drive.ts";
import { loadFolderTree, withFoldersInside } from "../shared-files/folders.ts";
import { kindOfMimeType } from "../shared-files/kinds.ts";
import { freeSlug, SLUG_LOCK } from "../shared-files/slug.ts";
import { FILE_THUMBNAIL_KIND } from "../shared-files/thumbnail.ts";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_MB,
  uploadType,
} from "../shared-files/uploadable.ts";
import {
  giveUpUpload,
  readUpload,
  shareUpload,
  startUpload,
  uploadSession,
  notReady,
  uploadSetup,
  type UploadProblem,
} from "../shared-files/uploads.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";

// Adding a file to Shared files, by link or by uploading it. Who may: members
// with "manage shared files", while the feature's switch is on. A file picked with Google's
// picker also comes with the short-lived Google permission the picker gave
// (`accessToken`): it is used for the reads below and never saved.
//
// Folders group the files in HQ only: making, moving, renaming or removing one
// changes nothing in Google Drive and notifies nobody.

const PERMISSION = "manage-shared-files";
const FEATURE = "shared-files";

export const linkUrl = z
  .string()
  .trim()
  .min(1, "Paste a link.")
  .max(2048, "Keep the link to 2048 characters or fewer.");
/** Google's short-lived permission from its file picker. */
export const pickerToken = z.string().trim().min(1).max(4096);
const fileName = z
  .string()
  .trim()
  .min(1, "Give the file a name.")
  .max(200, "Keep the name to 200 characters or fewer.");

/** Taken by every change to which folders there are and where they sit. */
const lockFolders = (tx: Database) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('shared-file-folders'))`,
  );

/** Throws `NotFound` unless the folder is there. Null is the top level, which always is. */
async function mustExist(tx: Database, folderId: string | null) {
  if (folderId === null) return;
  const [folder] = await tx
    .select({ id: sharedFileFolders.id })
    .from(sharedFileFolders)
    .where(eq(sharedFileFolders.id, folderId))
    // Held until the change commits, so it can't be removed meanwhile.
    .for("share");
  if (!folder) throw new NotFound("That folder");
}

/** What the link is like, for the Add file dialog. A read: it changes nothing in HQ. */
export const checkSharedLink = defineRead({
  input: z.object({ url: linkUrl, accessToken: pickerToken.optional() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: ({ db, actor, input }) => checkLink(db, actor.memberId, input),
});

/**
 * Turns on "Anyone with the link can view" for a Drive file the member
 * picked, with the permission the picker gave them, then checks the link
 * again. It changes who can open a chapter file, so it's in the audit log;
 * when Google refuses, the answer is the check's "It asks people to sign in".
 */
export const turnOnLinkSharing = defineAction({
  name: "shared-files.turn-on-link-sharing",
  input: z.object({ url: linkUrl, accessToken: pickerToken }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }): Promise<LinkCheck> => {
    const before = await checkLink(tx, actor.memberId, input, {
      countRead: false,
    });
    if (before.status !== "not-shared") return before;
    if (!(await shareWithAnyone(before.file.driveFileId!, input.accessToken))) {
      return { status: "sign-in" };
    }
    const after = await checkLink(tx, actor.memberId, input, {
      countRead: false,
    });
    return after.status === "passed" ? { ...after, turnedOn: true } : after;
  },
  audit: (_input, checked) =>
    checked.status === "passed" && checked.turnedOn
      ? {
          summary: "Turned on link sharing for a Drive file",
          recordType: "drive-file",
          recordId: checked.file.driveFileId!,
          recordName: checked.file.title,
        }
      : null,
});

const REFUSALS: Record<Exclude<LinkCheck["status"], "passed">, string> = {
  "sign-in": "It asks people to sign in.",
  "not-shared": "Only people given access can open it.",
  "not-found": "That page doesn't exist.",
  unreachable: "HQ couldn't reach it.",
  "not-a-link": "That isn't a link.",
  "already-added": "It's already in shared files.",
  "wrong-account": "Choose the file with a position account you hold.",
};

/** Puts a file in the list and tells every member, or answers null when it's there already. */
async function putInList(
  tx: Database,
  file: Omit<typeof sharedFiles.$inferInsert, "slug">,
): Promise<{ id: string; name: string } | null> {
  // One adder at a time picks a slug, so two files added together can't
  // choose the same one.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${SLUG_LOCK}))`);
  const slug = await freeSlug(tx, file.name);
  const [added] = await tx
    .insert(sharedFiles)
    .values({ ...file, slug })
    .onConflictDoNothing()
    .returning({ id: sharedFiles.id, name: sharedFiles.name });
  if (!added) return null;
  const adder = (await loadMemberNames(tx, [file.addedByMemberId])).get(
    file.addedByMemberId,
  );
  const everyone = await tx
    .select({ id: members.id })
    .from(members)
    .where(isNull(members.removedAt));
  await sendNotificationToMembers(
    tx,
    everyone.map((m) => m.id),
    {
      key: `file-added:${added.id}`,
      category: "announcements",
      kind: "file-added",
      icon: "folder",
      text: [
        { text: adder?.name ?? "Someone", bold: true },
        { text: " added " },
        { text: added.name, bold: true },
        { text: " to shared files" },
      ],
      href: `/files?file=${slug}`,
      email: { subject: `${added.name} was added to shared files` },
    },
  );
  return added;
}

/**
 * Adds the file at a link that anyone can open, checking it again first and
 * telling every member. `id` makes a double-submitted form one file.
 */
export const addSharedFile = defineAction({
  name: "shared-files.add",
  input: z.object({
    id: z.uuid().optional(),
    url: linkUrl,
    name: fileName,
    accessToken: pickerToken.optional(),
    /** The folder it goes in; none is the top level. */
    folderId: z.uuid().nullish(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  // The token is a secret, and a retry can come with a new one.
  once: ({ id, url, name, folderId }) => ({ id, url, name, folderId }),
  run: async ({ tx, actor, input }) => {
    if (input.id) {
      const [done] = await tx
        .select({ id: sharedFiles.id, name: sharedFiles.name })
        .from(sharedFiles)
        .where(eq(sharedFiles.id, input.id));
      if (done) return { ...done, created: false };
    }
    // The check reads the link and Google while the transaction is open: only
    // officers add files, and a read is capped at a few seconds.
    const checked = await checkLink(tx, actor.memberId, input, {
      countRead: false,
    });
    if (checked.status !== "passed") {
      throw new InvalidInput("url", REFUSALS[checked.status]);
    }
    const { file } = checked;
    const folderId = input.folderId ?? null;
    await mustExist(tx, folderId);
    const added = await putInList(tx, {
      ...(input.id ? { id: input.id } : {}),
      key: file.key,
      url: file.url,
      name: input.name,
      title: file.title,
      kind: file.kind,
      site: file.site,
      driveFileId: file.driveFileId,
      resourceKey: file.resourceKey,
      fileCreatedAt: file.createdAt ? new Date(file.createdAt) : null,
      fileModifiedAt: file.modifiedAt ? new Date(file.modifiedAt) : null,
      addedByMemberId: actor.memberId,
      folderId,
    });
    // Someone added the same file since the check.
    if (!added) throw new InvalidInput("url", REFUSALS["already-added"]);
    // A PDF kept anywhere but Drive gets HQ's own picture of its first page.
    // Drive files show Google's thumbnail instead.
    if (file.kind === "pdf" && !file.driveFileId) {
      await queueSideEffect(tx, {
        key: `${FILE_THUMBNAIL_KIND}:${added.id}`,
        kind: FILE_THUMBNAIL_KIND,
        payload: { fileId: added.id },
      });
    }
    return { id: added.id, name: added.name, created: true };
  },
  audit: (_input, file) =>
    file.created
      ? {
          summary: "Added a shared file",
          recordType: "shared-file",
          recordId: file.id,
          recordName: file.name,
        }
      : null,
});

/** The file an officer chose, checked before Google hears of it. */
const chosenFile = {
  name: z.string().trim().min(1).max(500),
  size: z
    .number()
    .int()
    .min(1, "The file is empty.")
    .max(MAX_UPLOAD_BYTES, `Files can be up to ${MAX_UPLOAD_MB} MB.`),
  contentType: z.string().max(200),
};

function takenType(file: { name: string; contentType: string }): string {
  const type = uploadType(file.name, file.contentType);
  if (!type) {
    throw new InvalidInput(
      "contentType",
      "HQ takes PDFs, images, and Word, Excel and PowerPoint files.",
    );
  }
  return type;
}

type Started =
  { status: "ready"; sessionUrl: string } | { status: UploadProblem };

/**
 * Starts an upload to the chapter's Drive and answers the address the browser
 * sends the file to. Nothing in HQ changes until it's finished.
 */
export const startSharedFileUpload = defineRead({
  input: z.object(chosenFile),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }): Promise<Started> => {
    const contentType = takenType(input);
    const setup = await uploadSetup(db);
    if (setup.state !== "ready") return { status: notReady(setup) };
    const started = await startUpload(db, {
      name: input.name,
      size: input.size,
      contentType,
      folderId: setup.folderId,
    });
    if (started === "not-found") return { status: "folder-gone" };
    return typeof started === "string"
      ? { status: started }
      : { status: "ready", ...started };
  },
});

/**
 * Adds an uploaded file: lets anyone with the link view it, puts it in the
 * list and tells every member. The id comes from the browser, so only a file
 * HQ's files account put in the upload folder is taken.
 */
export const finishSharedFileUpload = defineAction({
  name: "shared-files.finish-upload",
  input: z.object({
    driveFileId: z.string().regex(/^[\w-]{10,200}$/),
    name: fileName,
    /** The folder it goes in; none is the top level. */
    folderId: z.uuid().nullish(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  once: ({ driveFileId: id, ...input }) => ({ id, ...input }),
  run: async ({ tx, actor, input }) => {
    const key = `drive:${input.driveFileId}`;
    const already = async () => {
      const [file] = await tx
        .select({ id: sharedFiles.id, name: sharedFiles.name })
        .from(sharedFiles)
        .where(and(eq(sharedFiles.key, key), eq(sharedFiles.uploaded, true)));
      return file && { status: "added" as const, ...file, created: false };
    };
    const done = await already();
    if (done) return done;
    const folderId = input.folderId ?? null;
    await mustExist(tx, folderId);
    const setup = await uploadSetup(tx);
    if (setup.state !== "ready") return { status: notReady(setup) };
    const file = await readUpload(tx, input.driveFileId, setup.folderId);
    if (file === "not-found") throw new NotFound("That upload");
    if (typeof file === "string") return { status: file };
    // What arrived, whatever the browser said it would send.
    takenType({ name: file.name, contentType: file.mimeType });
    if ((file.size ?? 0) > MAX_UPLOAD_BYTES) {
      throw new InvalidInput("size", `Files can be up to ${MAX_UPLOAD_MB} MB.`);
    }
    const shared = await shareUpload(tx, file.id);
    if (shared !== "shared") return { status: shared };
    const opens = new URL(`https://drive.google.com/file/d/${file.id}/view`);
    if (file.resourceKey) {
      opens.searchParams.set("resourcekey", file.resourceKey);
    }
    const added = await putInList(tx, {
      key,
      url: opens.href,
      name: input.name,
      title: file.name,
      kind: kindOfMimeType(file.mimeType) ?? "file",
      site: opens.hostname,
      driveFileId: file.id,
      resourceKey: file.resourceKey ?? null,
      fileCreatedAt: file.createdTime,
      fileModifiedAt: file.modifiedTime,
      addedByMemberId: actor.memberId,
      folderId,
      uploaded: true,
    });
    if (added) return { status: "added" as const, ...added, created: true };
    // A second press got there first.
    const other = await already();
    if (!other) throw new NotFound("That upload");
    return other;
  },
  audit: (_input, file) =>
    file.status === "added" && file.created
      ? {
          summary: "Uploaded a shared file",
          recordType: "shared-file",
          recordId: file.id,
          recordName: file.name,
        }
      : null,
});

/**
 * Gives an upload up, whether it's still running or done but not added. The
 * session says which Drive file it made, so `driveFileId` isn't relied on. A
 * new version that had already reached Drive can't be taken back, so it's
 * recorded as `finishSharedFileVersion` does.
 */
export const cancelSharedFileUpload = defineRead({
  input: z.object({
    sessionUrl: z.string().max(4096),
    driveFileId: z.string().max(200).nullish(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const session = uploadSession(input.sessionUrl);
    if (!session) {
      throw new InvalidInput("sessionUrl", "That isn't an upload of HQ's.");
    }
    const given = await giveUpUpload(db, session);
    if (typeof given === "string") return { status: given };
    const recorded = await finishSharedFileVersion(db, actor, {
      fileId: given.listed,
    });
    return {
      status: recorded.ok ? recorded.data.status : ("cancelled" as const),
    };
  },
});

/** The Drive file of one uploaded from HQ: the only files HQ may change in Drive. */
async function uploadedFile(db: Database, fileId: string) {
  const [file] = await db
    .select({
      id: sharedFiles.id,
      name: sharedFiles.name,
      driveFileId: sharedFiles.driveFileId,
      modifiedAt: sharedFiles.fileModifiedAt,
    })
    .from(sharedFiles)
    .where(and(eq(sharedFiles.id, fileId), eq(sharedFiles.uploaded, true)));
  if (!file?.driveFileId) throw new NotFound("That uploaded file");
  return { ...file, driveFileId: file.driveFileId };
}

/** Starts an upload that replaces an uploaded file's content, as startSharedFileUpload does. */
export const newSharedFileVersion = defineRead({
  input: z.object({ fileId: z.uuid(), ...chosenFile }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }): Promise<Started> => {
    const contentType = takenType(input);
    const file = await uploadedFile(db, input.fileId);
    const setup = await uploadSetup(db);
    if (setup.state !== "ready") return { status: notReady(setup) };
    // Drive swaps the content before HQ hears of it, so what would stop HQ
    // from finishing is found out first.
    const now = await readUpload(db, file.driveFileId, null);
    if (now === "not-found") throw new NotFound("That file in Drive");
    if (typeof now === "string") return { status: now };
    const started = await startUpload(db, {
      fileId: file.driveFileId,
      size: input.size,
      contentType,
    });
    if (started === "not-found") throw new NotFound("That file in Drive");
    return typeof started === "string"
      ? { status: started }
      : { status: "ready", ...started };
  },
});

/** Records a new version once its content is in Drive. Nobody is told again. */
export const finishSharedFileVersion = defineAction({
  name: "shared-files.new-version",
  input: z.object({ fileId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    // Held until it's recorded: leaving the page while "Update file" is at work
    // records the same version, and it belongs in the audit log once.
    await tx
      .select({ id: sharedFiles.id })
      .from(sharedFiles)
      .where(eq(sharedFiles.id, input.fileId))
      .for("update");
    const file = await uploadedFile(tx, input.fileId);
    // It may have been uploaded to a folder chosen before this one.
    const now = await readUpload(tx, file.driveFileId, null);
    if (now === "not-found") throw new NotFound("That file in Drive");
    if (typeof now === "string") return { status: now };
    await tx
      .update(sharedFiles)
      .set({
        kind: kindOfMimeType(now.mimeType) ?? "file",
        fileModifiedAt: now.modifiedTime,
      })
      .where(eq(sharedFiles.id, file.id));
    return {
      status: "updated" as const,
      id: file.id,
      name: file.name,
      changed: file.modifiedAt?.getTime() !== now.modifiedTime.getTime(),
    };
  },
  audit: (_input, file) =>
    file.status === "updated" && file.changed
      ? {
          summary: "Uploaded a new version of a shared file",
          recordType: "shared-file",
          recordId: file.id,
          recordName: file.name,
        }
      : null,
});

/** Changes a file's name in HQ. Drive, or the site the link goes to, is untouched. */
export const renameSharedFile = defineAction({
  name: "shared-files.rename",
  input: z.object({
    fileId: z.uuid(),
    name: fileName,
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [before] = await tx
      .select({ name: sharedFiles.name })
      .from(sharedFiles)
      .where(eq(sharedFiles.id, input.fileId))
      .for("update");
    if (!before) throw new NotFound("That file");
    await tx
      .update(sharedFiles)
      .set({ name: input.name })
      .where(eq(sharedFiles.id, input.fileId));
    return {
      id: input.fileId,
      name: input.name,
      changed: before.name !== input.name,
    };
  },
  audit: (_input, file) =>
    file.changed
      ? {
          summary: "Renamed a shared file",
          recordType: "shared-file",
          recordId: file.id,
          recordName: file.name,
        }
      : null,
});

/** Deletes HQ's own pictures of files that left the list. */
async function removePictures(
  tx: Database,
  storedFileIds: string[],
  memberId: string,
) {
  const pictures = await tx
    .select()
    .from(storedFiles)
    .where(
      and(
        inArray(storedFiles.id, storedFileIds),
        isNull(storedFiles.deletedAt),
      ),
    );
  for (const picture of pictures) {
    await removeStoredFileAfterCommit(
      tx,
      picture,
      memberId,
      "Removed with its shared file",
    );
  }
}

/** Takes a file out of Shared files, with HQ's picture of it. The file itself stays where it is. */
export const removeSharedFile = defineAction({
  name: "shared-files.remove",
  input: z.object({ fileId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const [file] = await tx
      .select({
        id: sharedFiles.id,
        name: sharedFiles.name,
        thumbnailFileId: sharedFiles.thumbnailFileId,
      })
      .from(sharedFiles)
      .where(eq(sharedFiles.id, input.fileId))
      .for("update");
    if (!file) throw new NotFound("That file");
    await tx.delete(sharedFiles).where(eq(sharedFiles.id, file.id));
    if (file.thumbnailFileId) {
      await removePictures(tx, [file.thumbnailFileId], actor.memberId);
    }
    return { id: file.id, name: file.name };
  },
  audit: (_input, file) => ({
    summary: "Removed a shared file",
    recordType: "shared-file",
    recordId: file.id,
    recordName: file.name,
  }),
});

const folderName = z
  .string()
  .trim()
  .min(1, "Give the folder a name.")
  .max(200, "Keep the name to 200 characters or fewer.");

/** Refuses a name another folder in the same place already has, whatever its case. */
async function refuseTakenName(
  tx: Database,
  field: string,
  folder: { id?: string; name: string; parentId: string | null },
) {
  const [taken] = await tx
    .select({ name: sharedFileFolders.name })
    .from(sharedFileFolders)
    .where(
      and(
        folder.parentId === null
          ? isNull(sharedFileFolders.parentId)
          : eq(sharedFileFolders.parentId, folder.parentId),
        sql`lower(${sharedFileFolders.name}) = lower(${folder.name})`,
        folder.id ? ne(sharedFileFolders.id, folder.id) : undefined,
      ),
    );
  if (taken) {
    throw new InvalidInput(
      field,
      `There's already a folder called ${taken.name} here.`,
    );
  }
}

/** Makes a folder. `id` makes a double-submitted form one folder. */
export const createSharedFolder = defineAction({
  name: "shared-files.create-folder",
  input: z.object({
    id: z.uuid().optional(),
    parentId: z.uuid().nullish(),
    name: folderName,
  }),
  permission: PERMISSION,
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    await lockFolders(tx);
    const columns = {
      id: sharedFileFolders.id,
      name: sharedFileFolders.name,
      slug: sharedFileFolders.slug,
    };
    if (input.id) {
      const [done] = await tx
        .select(columns)
        .from(sharedFileFolders)
        .where(eq(sharedFileFolders.id, input.id));
      if (done) return { ...done, created: false };
    }
    const parentId = input.parentId ?? null;
    await mustExist(tx, parentId);
    await refuseTakenName(tx, "name", { name: input.name, parentId });
    const [made] = await tx
      .insert(sharedFileFolders)
      .values({
        ...(input.id ? { id: input.id } : {}),
        parentId,
        name: input.name,
        slug: await freeSlug(tx, input.name, "folder"),
        createdByMemberId: actor.memberId,
      })
      .returning(columns);
    return { ...made!, created: true };
  },
  audit: (_input, folder) =>
    folder.created
      ? {
          summary: "Made a shared files folder",
          recordType: "shared-file-folder",
          recordId: folder.id,
          recordName: folder.name,
        }
      : null,
});

/** Changes a folder's name. Its address stays the same, so links to it keep working. */
export const renameSharedFolder = defineAction({
  name: "shared-files.rename-folder",
  input: z.object({ folderId: z.uuid(), name: folderName }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    await lockFolders(tx);
    const [before] = await tx
      .select({
        name: sharedFileFolders.name,
        parentId: sharedFileFolders.parentId,
      })
      .from(sharedFileFolders)
      .where(eq(sharedFileFolders.id, input.folderId));
    if (!before) throw new NotFound("That folder");
    await refuseTakenName(tx, "name", {
      id: input.folderId,
      name: input.name,
      parentId: before.parentId,
    });
    await tx
      .update(sharedFileFolders)
      .set({ name: input.name })
      .where(eq(sharedFileFolders.id, input.folderId));
    return {
      id: input.folderId,
      name: input.name,
      changed: before.name !== input.name,
    };
  },
  audit: (_input, folder) =>
    folder.changed
      ? {
          summary: "Renamed a shared files folder",
          recordType: "shared-file-folder",
          recordId: folder.id,
          recordName: folder.name,
        }
      : null,
});

/** Moves a file or a folder into a folder, or to the top level with no `toFolderId`. */
export const moveSharedItem = defineAction({
  name: "shared-files.move",
  input: z
    .object({
      fileId: z.uuid().optional(),
      folderId: z.uuid().optional(),
      toFolderId: z.uuid().nullish(),
    })
    .refine((i) => Boolean(i.fileId) !== Boolean(i.folderId), {
      message: "Choose one file or folder to move.",
    }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const to = input.toFolderId ?? null;
    if (input.fileId) {
      await mustExist(tx, to);
      const [file] = await tx
        .select({ name: sharedFiles.name, from: sharedFiles.folderId })
        .from(sharedFiles)
        .where(eq(sharedFiles.id, input.fileId))
        .for("update");
      if (!file) throw new NotFound("That file");
      await tx
        .update(sharedFiles)
        .set({ folderId: to })
        .where(eq(sharedFiles.id, input.fileId));
      return { type: "file" as const, id: input.fileId, to, ...file };
    }

    const id = input.folderId!;
    await lockFolders(tx);
    await mustExist(tx, to);
    const tree = await loadFolderTree(tx);
    const folder = tree.byId.get(id);
    if (!folder) throw new NotFound("That folder");
    if (to !== null && withFoldersInside(tree, id).includes(to)) {
      throw new InvalidInput(
        "toFolderId",
        "A folder can't go into itself or a folder inside it.",
      );
    }
    await refuseTakenName(tx, "toFolderId", {
      id,
      name: folder.name,
      parentId: to,
    });
    await tx
      .update(sharedFileFolders)
      .set({ parentId: to })
      .where(eq(sharedFileFolders.id, id));
    return {
      type: "folder" as const,
      id,
      to,
      name: folder.name,
      from: folder.parentId,
    };
  },
  audit: (_input, moved) =>
    moved.from === moved.to
      ? null
      : {
          summary:
            moved.type === "file"
              ? "Moved a shared file"
              : "Moved a shared files folder",
          recordType:
            moved.type === "file" ? "shared-file" : "shared-file-folder",
          recordId: moved.id,
          recordName: moved.name,
        },
});

/**
 * Takes a folder out of Shared files with every file and folder in it, and
 * HQ's pictures of those files. The files themselves stay where they are.
 */
export const removeSharedFolder = defineAction({
  name: "shared-files.remove-folder",
  input: z.object({ folderId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await lockFolders(tx);
    const tree = await loadFolderTree(tx);
    const folder = tree.byId.get(input.folderId);
    if (!folder) throw new NotFound("That folder");
    const inside = withFoldersInside(tree, folder.id);
    // Waits for a file being added or moved into one of them, and stops
    // another, so its picture isn't left behind.
    await tx
      .select({ id: sharedFileFolders.id })
      .from(sharedFileFolders)
      .where(inArray(sharedFileFolders.id, inside))
      .for("update");
    // Held too, so a file moved out keeps its picture and one being saved
    // is seen.
    const files = await tx
      .select({ picture: sharedFiles.thumbnailFileId })
      .from(sharedFiles)
      .where(inArray(sharedFiles.folderId, inside))
      .for("update");
    // The files and folders inside go with it.
    await tx
      .delete(sharedFileFolders)
      .where(eq(sharedFileFolders.id, folder.id));
    await removePictures(
      tx,
      files.flatMap((f) => f.picture ?? []),
      actor.memberId,
    );
    return { id: folder.id, name: folder.name };
  },
  audit: (_input, folder) => ({
    summary: "Removed a shared files folder",
    recordType: "shared-file-folder",
    recordId: folder.id,
    recordName: folder.name,
  }),
});

// ---- stars ---------------------------------------------------------------------------------

const starInput = z
  .object({
    fileId: z.uuid().optional(),
    folderId: z.uuid().optional(),
    on: z.boolean(),
  })
  .refine((i) => Boolean(i.fileId) !== Boolean(i.folderId), {
    message: "Choose one file or folder to star.",
  });

/** The file or folder to star, held so it can't be removed meanwhile. */
async function itemToStar(tx: Database, input: z.infer<typeof starInput>) {
  const table = input.fileId ? sharedFiles : sharedFileFolders;
  const [item] = await tx
    .select({
      id: table.id,
      name: table.name,
      everyoneAt: table.starredForEveryoneAt,
    })
    .from(table)
    .where(eq(table.id, (input.fileId ?? input.folderId)!))
    .for("update");
  if (!item) throw new NotFound(input.fileId ? "That file" : "That folder");
  return { ...item, table };
}

/** A member's own star, which nobody else sees, the audit log included. */
export const starSharedItem = defineAction({
  name: "shared-files.star",
  input: starInput,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { id } = await itemToStar(tx, input);
    const star = {
      memberId: actor.memberId,
      ...(input.fileId ? { fileId: id } : { folderId: id }),
    };
    if (input.on) {
      await tx.insert(sharedFileStars).values(star).onConflictDoNothing();
    } else {
      await tx
        .delete(sharedFileStars)
        .where(
          and(
            eq(sharedFileStars.memberId, actor.memberId),
            eq(
              input.fileId ? sharedFileStars.fileId : sharedFileStars.folderId,
              id,
            ),
          ),
        );
    }
    return { id, on: input.on };
  },
  audit: () => null,
});

/** A star every member sees. Nobody is notified. */
export const starSharedItemForEveryone = defineAction({
  name: "shared-files.star-for-everyone",
  input: starInput,
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { id, name, everyoneAt, table } = await itemToStar(tx, input);
    const changed = (everyoneAt !== null) !== input.on;
    if (changed) {
      await tx
        .update(table)
        .set({
          starredForEveryoneByMemberId: input.on ? actor.memberId : null,
          starredForEveryoneAt: input.on ? now() : null,
        })
        .where(eq(table.id, id));
    }
    return { id, name, on: input.on, changed };
  },
  audit: (input, item) =>
    item.changed
      ? {
          summary: `${item.on ? "Starred" : "Unstarred"} a shared ${input.fileId ? "file" : "files folder"} for everyone`,
          recordType: input.fileId ? "shared-file" : "shared-file-folder",
          recordId: item.id,
          recordName: item.name,
        }
      : null,
});
