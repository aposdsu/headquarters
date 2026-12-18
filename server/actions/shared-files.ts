import { eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { members, sharedFiles, storedFiles } from "../db/schema.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { loadMemberNames } from "../members/name.ts";
import { sendNotificationToMembers } from "../notifications/send.ts";
import { checkLink, type LinkCheck } from "../shared-files/check.ts";
import { shareWithAnyone } from "../shared-files/drive.ts";
import { freeSlug, SLUG_LOCK } from "../shared-files/slug.ts";
import { FILE_THUMBNAIL_KIND } from "../shared-files/thumbnail.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";

// Adding a file to Shared files by link. Who may: members with "manage shared
// files", while the feature's switch is on. A file picked with Google's
// picker also comes with the short-lived Google permission the picker gave
// (`accessToken`): it is used for the reads below and never saved.

const PERMISSION = "manage-shared-files";
const FEATURE = "shared-files";

const url = z
  .string()
  .trim()
  .min(1, "Paste a link.")
  .max(2048, "Keep the link to 2048 characters or fewer.");
const accessToken = z.string().trim().min(1).max(4096);

/** What the link is like, for the Add file dialog. A read: it changes nothing in HQ. */
export const checkSharedLink = defineRead({
  input: z.object({ url, accessToken: accessToken.optional() }),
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
  input: z.object({ url, accessToken }),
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

/**
 * Adds the file at a link that anyone can open, checking it again first and
 * telling every member. `id` makes a double-submitted form one file.
 */
export const addSharedFile = defineAction({
  name: "shared-files.add",
  input: z.object({
    id: z.uuid().optional(),
    url,
    name: z
      .string()
      .trim()
      .min(1, "Give the file a name.")
      .max(200, "Keep the name to 200 characters or fewer."),
    accessToken: accessToken.optional(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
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
    // One adder at a time picks a slug, so two files added together can't
    // choose the same one.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${SLUG_LOCK}))`);
    const slug = await freeSlug(tx, input.name);
    const [added] = await tx
      .insert(sharedFiles)
      .values({
        ...(input.id ? { id: input.id } : {}),
        key: file.key,
        url: file.url,
        name: input.name,
        slug,
        title: file.title,
        kind: file.kind,
        site: file.site,
        driveFileId: file.driveFileId,
        resourceKey: file.resourceKey,
        fileCreatedAt: file.createdAt ? new Date(file.createdAt) : null,
        fileModifiedAt: file.modifiedAt ? new Date(file.modifiedAt) : null,
        addedByMemberId: actor.memberId,
      })
      .onConflictDoNothing()
      .returning({ id: sharedFiles.id, name: sharedFiles.name });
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

    const adder = (await loadMemberNames(tx, [actor.memberId])).get(
      actor.memberId,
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

/** Changes a file's name in HQ. Drive, or the site the link goes to, is untouched. */
export const renameSharedFile = defineAction({
  name: "shared-files.rename",
  input: z.object({
    fileId: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1, "Give the file a name.")
      .max(200, "Keep the name to 200 characters or fewer."),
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
      const [picture] = await tx
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.id, file.thumbnailFileId));
      if (picture && !picture.deletedAt) {
        await removeStoredFileAfterCommit(
          tx,
          picture,
          actor.memberId,
          "Removed with its shared file",
        );
      }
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
