import { and, eq, isNotNull, isNull, like, notInArray } from "drizzle-orm";
import { z } from "zod";
import {
  loneLinks,
  PRIORITIES,
  type AnnouncementAudience,
} from "../../lib/announcements.ts";
import { audienceMembers } from "../announcements.ts";
import { reachesMember } from "../audience.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  announcements,
  notifications,
  scheduledJob,
  storedFiles,
} from "../db/schema.ts";
import { fromWallClock } from "../events.ts";
import type { Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { rescheduleJob, scheduleJob } from "../jobs/schedule.ts";
import { loadMemberNames } from "../members/name.ts";
import { sendNotification } from "../notifications/send.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  removeStoredFileAfterCommit,
  type StoredFile,
} from "../storage/files.ts";
import { defineAction, InvalidInput, NotFound, type Actor } from "./define.ts";

// Posting, scheduling, editing and deleting announcements. A scheduled one is
// one scheduled_job row until its time; posting it, then or with Post now,
// marks it posted in the same statement that checks it isn't yet, so it can
// never post twice.

export const POST_KIND = "announcement-post";

const ids = z.array(z.uuid()).max(500).default([]);

export const audienceChoice = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("everyone") }),
  z.object({ kind: z.literal("executive-board") }),
  z.object({ kind: z.literal("account-types"), accountTypeIds: ids }),
  z.object({
    kind: z.literal("custom"),
    accountTypeIds: ids,
    groupIds: ids,
    positionIds: ids,
    memberIds: ids,
  }),
]);

const fields = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Write the announcement before posting it.")
    .max(5000),
  imageFileId: z.uuid().nullish(),
  imageDescription: z.string().trim().max(300).nullish(),
  audience: audienceChoice,
  priority: z.enum(PRIORITIES).default("standard"),
  // Wall-clock time in the chapter's time zone; left out, it posts now.
  postAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .nullish(),
  // The links the poster kept a preview card for.
  cardLinks: z.array(z.string().max(2000)).max(20).default([]),
});

/** The audience's own errors, under "audience" for the form. */
function chosen(
  input: { audience: z.output<typeof audienceChoice> },
  ctx: z.RefinementCtx,
) {
  const a = input.audience;
  if (a.kind === "account-types" && !a.accountTypeIds.length) {
    ctx.addIssue({
      code: "custom",
      path: ["audience"],
      message: "Choose at least one account type.",
    });
  }
  if (
    a.kind === "custom" &&
    ![a.accountTypeIds, a.groupIds, a.positionIds, a.memberIds].some(
      (list) => list.length,
    )
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["audience"],
      message: "Choose who it's for.",
    });
  }
}

type Fields = z.output<typeof fields>;

const jobKey = (id: string) => `announcement:${id}`;

/** When a scheduled one posts, checked: on a quarter hour and not yet passed. */
async function postTime(tx: Database, wall: string): Promise<Date> {
  const at = fromWallClock(wall, (await getChapterSettings(tx)).timeZone);
  // Placeholder copy, not yet worded by the designer.
  if (at.getUTCMinutes() % 15 !== 0) {
    throw new InvalidInput("postAt", "Pick a time on the quarter hour.");
  }
  if (at.getTime() <= now().getTime()) {
    throw new InvalidInput("postAt", "Pick a time that hasn't passed.");
  }
  return at;
}

/** The image as a confirmed upload of the actor's (or the one already there), or null. */
async function checkedImage(
  tx: Database,
  actor: Actor,
  fileId: string | null | undefined,
  current: string | null,
): Promise<string | null> {
  if (!fileId) return null;
  if (fileId === current) return current;
  const [file] = await tx
    .select({ id: storedFiles.id })
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.id, fileId),
        eq(storedFiles.kind, "announcement-image"),
        eq(storedFiles.uploadedBy, actor.memberId),
        isNotNull(storedFiles.confirmedAt),
        isNull(storedFiles.deletedAt),
      ),
    );
  // Placeholder copy, not yet worded by the designer.
  if (!file) throw new InvalidInput("imageFileId", "Add the image again.");
  return file.id;
}

/** What's saved for the fields, whichever action saves them. */
function columns(input: Fields, imageFileId: string | null) {
  const a = input.audience;
  const saved: AnnouncementAudience =
    a.kind === "custom" || a.kind === "account-types" ? a : { kind: a.kind };
  const lone = loneLinks(input.text);
  return {
    text: input.text,
    imageFileId,
    imageDescription: imageFileId ? input.imageDescription || null : null,
    audience: saved,
    priority: input.priority,
    cardLinks: input.cardLinks.filter((url) => lone.includes(url)),
  };
}

/** A stored file's record, to delete it once an announcement no longer uses it. */
async function fileRecord(tx: Database, id: string): Promise<StoredFile> {
  const [file] = await tx
    .select()
    .from(storedFiles)
    .where(eq(storedFiles.id, id));
  return file!;
}

/** The announcement, locked, when the actor may manage it. */
async function managed(tx: Database, actor: Actor, id: string) {
  const [row] = await tx
    .select()
    .from(announcements)
    .where(eq(announcements.id, id))
    .for("update");
  if (!row) throw new NotFound("That announcement");
  if (
    row.postedBy !== actor.memberId &&
    !reachesMember(await loadAccess(tx, actor.memberId), row.audience)
  ) {
    throw new NotFound("That announcement");
  }
  return row;
}

/**
 * Posts it now, if it isn't posted yet, and notifies its audience. Answers
 * false when it was already posted or is gone.
 */
async function publish(tx: Database, id: string): Promise<boolean> {
  const [row] = await tx
    .update(announcements)
    .set({ postedAt: now() })
    .where(and(eq(announcements.id, id), isNull(announcements.postedAt)))
    .returning();
  if (!row) return false;
  // A job still waiting for its time is done with.
  await tx
    .update(scheduledJob)
    .set({ queuedAt: now() })
    .where(
      and(eq(scheduledJob.key, jobKey(id)), isNull(scheduledJob.queuedAt)),
    );
  const poster = (await loadMemberNames(tx, [row.postedBy])).get(row.postedBy);
  const name = poster?.name ?? "";
  const important = row.priority === "important";
  const firstLine = row.text.split("\n")[0]!.trim();
  const execBoard = row.audience.kind === "executive-board";
  // ponytail: one insert per member, so a few hundred for Everyone; batch
  // them if posting to the whole chapter gets slow.
  for (const memberId of await audienceMembers(tx, row.audience)) {
    if (memberId === row.postedBy) continue;
    await sendNotification(tx, {
      key: `${jobKey(id)}:${memberId}`,
      memberId,
      category: "announcements",
      kind: "announcement",
      icon: "megaphone",
      text: [
        { text: name, bold: true },
        {
          text: important
            ? ` posted an important announcement: ${firstLine}`
            : " posted an announcement.",
        },
      ],
      href: `/announcements#announcement-${id}`,
      // Placeholder copy, not yet worded by the designer. Sent only to
      // members who turned announcement emails on.
      email: {
        subject: important
          ? `Important announcement from ${name}`
          : `New announcement from ${name}`,
      },
      announcement: {
        tone: null,
        priority: important ? "important" : "standard",
        popup: false,
        execBoard,
      },
    });
  }
  return true;
}

/** The job that posts a scheduled announcement at its time. */
export const postScheduled: Handler = async ({ payload, db }) => {
  const { announcementId } = z
    .object({ announcementId: z.uuid() })
    .parse(payload);
  await db.transaction((tx) => publish(tx, announcementId).then(() => {}));
};

/** Takes away the notifications of people an announcement no longer reaches. */
async function hideFromOthers(tx: Database, id: string, reach: string[]) {
  await tx
    .delete(notifications)
    .where(
      and(
        like(notifications.key, `${jobKey(id)}:%`),
        reach.length ? notInArray(notifications.memberId, reach) : undefined,
      ),
    );
}

export const postAnnouncement = defineAction({
  name: "announcements.post",
  input: fields.extend({ id: z.uuid().optional() }).superRefine(chosen),
  permission: "post-announcements",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const postAt = input.postAt ? await postTime(tx, input.postAt) : null;
    const imageFileId = await checkedImage(tx, actor, input.imageFileId, null);
    const [row] = await tx
      .insert(announcements)
      .values({
        ...(input.id ? { id: input.id } : {}),
        ...columns(input, imageFileId),
        postedBy: actor.memberId,
        postAt,
      })
      // The form's id: posting twice makes one announcement.
      .onConflictDoNothing()
      .returning({ id: announcements.id });
    if (!row) return { id: input.id!, created: false };
    if (imageFileId) {
      await tx
        .update(storedFiles)
        .set({ belongsToType: "announcement", belongsToId: row.id })
        .where(eq(storedFiles.id, imageFileId));
    }
    if (postAt) {
      await scheduleJob(tx, getQStash(), {
        key: jobKey(row.id),
        kind: POST_KIND,
        payload: { announcementId: row.id },
        timing: "reminder",
        due: postAt,
      });
    } else {
      await publish(tx, row.id);
    }
    return { id: row.id, created: true };
  },
  audit: (input, { id, created }) =>
    created
      ? {
          summary: input.postAt
            ? "Scheduled an announcement"
            : "Posted an announcement",
          recordType: "announcement",
          recordId: id,
          recordName: input.text.slice(0, 60),
        }
      : null,
});

export const updateAnnouncement = defineAction({
  name: "announcements.update",
  input: fields.extend({ id: z.uuid() }).superRefine(chosen),
  permission: "post-announcements",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const row = await managed(tx, actor, input.id);
    const scheduled = row.postedAt === null;
    // A posted announcement can't be scheduled again.
    const postAt =
      scheduled && input.postAt ? await postTime(tx, input.postAt) : null;
    const imageFileId = await checkedImage(
      tx,
      actor,
      input.imageFileId,
      row.imageFileId,
    );
    await tx
      .update(announcements)
      .set({
        ...columns(input, imageFileId),
        ...(scheduled ? { postAt } : { editedAt: now() }),
      })
      .where(eq(announcements.id, row.id));
    if (imageFileId && imageFileId !== row.imageFileId) {
      await tx
        .update(storedFiles)
        .set({ belongsToType: "announcement", belongsToId: row.id })
        .where(eq(storedFiles.id, imageFileId));
    }
    if (row.imageFileId && row.imageFileId !== imageFileId) {
      await removeStoredFileAfterCommit(
        tx,
        await fileRecord(tx, row.imageFileId),
        actor.memberId,
        "Taken off its announcement",
      );
    }
    if (!scheduled) {
      const saved = await tx
        .select({ audience: announcements.audience })
        .from(announcements)
        .where(eq(announcements.id, row.id));
      await hideFromOthers(
        tx,
        row.id,
        await audienceMembers(tx, saved[0]!.audience),
      );
    } else if (postAt) {
      await rescheduleJob(tx, getQStash(), {
        key: jobKey(row.id),
        timing: "reminder",
        due: postAt,
      });
    } else {
      // Changed to Post now.
      await publish(tx, row.id);
    }
    return { id: row.id };
  },
  audit: (input, { id }) => ({
    summary: "Edited an announcement",
    recordType: "announcement",
    recordId: id,
    recordName: input.text.slice(0, 60),
  }),
});

export const postScheduledAnnouncementNow = defineAction({
  name: "announcements.post-now",
  input: z.object({ id: z.uuid() }),
  permission: "post-announcements",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const row = await managed(tx, actor, input.id);
    if (!(await publish(tx, row.id))) {
      throw new NotFound("That scheduled announcement");
    }
    return { id: row.id, text: row.text };
  },
  audit: (_input, { id, text }) => ({
    summary: "Posted a scheduled announcement now",
    recordType: "announcement",
    recordId: id,
    recordName: text.slice(0, 60),
  }),
});

export const deleteAnnouncement = defineAction({
  name: "announcements.delete",
  input: z.object({ id: z.uuid() }),
  permission: "post-announcements",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const row = await managed(tx, actor, input.id);
    await hideFromOthers(tx, row.id, []);
    await tx.delete(scheduledJob).where(eq(scheduledJob.key, jobKey(row.id)));
    await tx.delete(announcements).where(eq(announcements.id, row.id));
    if (row.imageFileId) {
      await removeStoredFileAfterCommit(
        tx,
        await fileRecord(tx, row.imageFileId),
        actor.memberId,
        "Its announcement was deleted",
      );
    }
    return { id: row.id, text: row.text };
  },
  audit: (_input, { id, text }) => ({
    summary: "Deleted an announcement",
    recordType: "announcement",
    recordId: id,
    recordName: text.slice(0, 60),
  }),
});
