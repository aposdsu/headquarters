import { isDeepStrictEqual } from "node:util";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  notInArray,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  BANNER_TEXT_MAX,
  BANNER_TONES,
  loneLinks,
  PRIORITIES,
  WINDOW_DAYS,
  type AnnouncementAudience,
} from "../../lib/announcements.ts";
import {
  announcementVersion,
  audienceMembers,
  liveTone,
  mayManage,
  newlyReached,
} from "../announcements.ts";
import { reachesMember } from "../audience.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  announcementDismissals,
  announcementReached,
  announcements,
  notifications,
  scheduledJob,
  storedFiles,
} from "../db/schema.ts";
import { fromWallClock } from "../events.ts";
import { deliverSoon, queuedWorkIn, type Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { rescheduleJob, scheduleJob } from "../jobs/schedule.ts";
import { loadMemberNames } from "../members/name.ts";
import { sendNotificationToMembers } from "../notifications/send.ts";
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

const wallClock = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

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
  // A banner across the top of every page and a pop-up when members open
  // HQ, each its own window as wall-clock times in the chapter's time zone.
  // Each group is all or none: leave every field of one out for no banner.
  bannerText: z.string().trim().max(2000).nullish(),
  bannerTone: z.enum(BANNER_TONES).nullish(),
  bannerFrom: wallClock.nullish(),
  bannerUntil: wallClock.nullish(),
  popupTitle: z.string().trim().max(200).nullish(),
  popupText: z.string().trim().max(5000).nullish(),
  popupFrom: wallClock.nullish(),
  popupUntil: wallClock.nullish(),
});

/** Whether a banner or pop-up is on: any of its fields is filled in. */
const bannerOn = (i: Fields) =>
  [i.bannerText, i.bannerTone, i.bannerFrom, i.bannerUntil].some((v) => v);
const popupOn = (i: Fields) =>
  [i.popupTitle, i.popupText, i.popupFrom, i.popupUntil].some((v) => v);

/** Each filled-in banner or pop-up's own errors, under its field for the form. */
function windowsChosen(input: Fields, ctx: z.RefinementCtx) {
  const refuse = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  if (bannerOn(input)) {
    if (!input.bannerText) refuse("bannerText", "Enter the banner text.");
    else if (input.bannerText.length > BANNER_TEXT_MAX) {
      refuse("bannerText", "Keep the banner text to 120 characters or fewer.");
    }
    if (!input.bannerUntil) {
      refuse("bannerUntil", "Choose when the banner ends.");
    }
  }
  if (popupOn(input)) {
    if (!input.popupTitle) refuse("popupTitle", "Give the pop-up a title.");
    if (!input.popupUntil) {
      refuse("popupUntil", "Choose when the pop-up ends.");
    }
  }
}

/** The audience's own errors, under "audience" for the form. */
function chosen(
  input: Fields & { audience: z.output<typeof audienceChoice> },
  ctx: z.RefinementCtx,
) {
  windowsChosen(input, ctx);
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
  if (at.getUTCMinutes() % 15 !== 0) {
    throw new InvalidInput(
      "postAt",
      "Choose a time on the quarter hour, like 2:15 PM.",
    );
  }
  if (at.getTime() <= now().getTime()) {
    throw new InvalidInput("postAt", "Choose a time that hasn't passed.");
  }
  return at;
}

const DAY = 24 * 60 * 60 * 1000;

type Saved = typeof announcements.$inferSelect;

/**
 * One banner's or pop-up's window, checked. It counts from when the
 * announcement posts, so a "Show from" before that is moved up to it, and
 * "now" (no time) is that moment. It ends at a quarter hour, after it
 * starts, and within 30 days of when it first shows. A window already saved
 * and not changed is left as it is, even once it has ended.
 */
function checkedWindow(
  zone: string,
  posting: Date,
  key: "banner" | "popup",
  wall: { from: string | null | undefined; until: string },
  saved: { from: Date | null; until: Date | null },
): { from: Date; until: Date } {
  const at = now();
  const noun = key === "banner" ? "banner" : "pop-up";
  const asked = wall.from ? fromWallClock(wall.from, zone) : posting;
  if (wall.from && asked.getUTCMinutes() % 15 !== 0) {
    throw new InvalidInput(
      `${key}From`,
      "Choose a time on the quarter hour, like 2:15 PM.",
    );
  }
  const until = fromWallClock(wall.until, zone);
  if (until.getUTCMinutes() % 15 !== 0) {
    throw new InvalidInput(
      `${key}Until`,
      "Choose a time on the quarter hour, like 2:15 PM.",
    );
  }
  const from = asked < posting ? posting : asked;
  const changed = saved.until?.getTime() !== until.getTime();
  if (changed && until <= at) {
    throw new InvalidInput(`${key}Until`, "Choose a time that hasn't passed.");
  }
  if (until <= from) {
    throw new InvalidInput(
      `${key}Until`,
      `Choose a time after the ${noun} starts.`,
    );
  }
  if (changed) {
    const limit = Math.max(at.getTime(), posting.getTime()) + WINDOW_DAYS * DAY;
    if (until.getTime() > limit) {
      throw new InvalidInput(
        `${key}Until`,
        `A ${noun} can show for up to ${WINDOW_DAYS} days.`,
      );
    }
  }
  return { from, until };
}

type Window = { from: Date; until: Date };

/** An announcement's banner and pop-up columns: each all set, or all null when it's off. */
const windowsOf = (
  input: Fields,
  banner: Window | null,
  popup: Window | null,
) => ({
  bannerText: banner ? input.bannerText! : null,
  bannerTone: banner ? (input.bannerTone ?? "warning") : null,
  bannerFrom: banner?.from ?? null,
  bannerUntil: banner?.until ?? null,
  popupTitle: popup ? input.popupTitle! : null,
  popupText: popup ? input.popupText || input.text : null,
  popupFrom: popup?.from ?? null,
  popupUntil: popup?.until ?? null,
});

/**
 * The columns for an announcement's banner and pop-up, their windows checked.
 * `posting` is when the announcement posts (or posted).
 */
async function windowColumns(
  tx: Database,
  input: Fields,
  posting: Date,
  saved: Saved | null,
) {
  const zone = (await getChapterSettings(tx)).timeZone;
  const banner = bannerOn(input)
    ? checkedWindow(
        zone,
        posting,
        "banner",
        { from: input.bannerFrom, until: input.bannerUntil! },
        { from: saved?.bannerFrom ?? null, until: saved?.bannerUntil ?? null },
      )
    : null;
  const popup = popupOn(input)
    ? checkedWindow(
        zone,
        posting,
        "popup",
        { from: input.popupFrom, until: input.popupUntil! },
        { from: saved?.popupFrom ?? null, until: saved?.popupUntil ?? null },
      )
    : null;
  return windowsOf(input, banner, popup);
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
    )
    // Held, so the daily clean-up can't delete it while the save commits.
    .for("share");
  if (!file)
    throw new InvalidInput(
      "imageFileId",
      "The image didn't upload. Choose it again.",
    );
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
  if (!mayManage(await loadAccess(tx, actor.memberId), row)) {
    throw new NotFound("That announcement");
  }
  return row;
}

type Written = Omit<
  Saved,
  | "id"
  | "postedBy"
  | "postAt"
  | "postedAt"
  | "editedAt"
  | "createdAt"
  | "pinnedAt"
>;

/** What someone wrote, in one form, to tell whether two versions differ. */
function comparable(written: Written, posting: Date) {
  // The order things were chosen in isn't a change.
  const audience = Object.fromEntries(
    Object.entries(written.audience).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.toSorted() : value,
    ]),
  );
  // A window can't begin before the announcement posts.
  const from = (at: Date | null) =>
    at && Math.max(at.getTime(), posting.getTime());
  return {
    text: written.text,
    imageFileId: written.imageFileId,
    imageDescription: written.imageDescription,
    audience,
    priority: written.priority,
    cardLinks: written.cardLinks,
    bannerText: written.bannerText,
    bannerTone: written.bannerTone,
    bannerFrom: from(written.bannerFrom),
    bannerUntil: written.bannerUntil?.getTime(),
    popupTitle: written.popupTitle,
    popupText: written.popupText,
    popupFrom: from(written.popupFrom),
    popupUntil: written.popupUntil?.getTime(),
  };
}

/**
 * The announcement this form's id already made, or null when it made none. A
 * first try can post and its answer still be lost, so the second says whether
 * what's sent now is what was saved. Someone else's is as good as not there.
 */
async function alreadyPosted(
  tx: Database,
  actor: Actor,
  input: Fields & { id?: string },
) {
  if (!input.id) return null;
  const [row] = await tx
    .select()
    .from(announcements)
    .where(eq(announcements.id, input.id));
  if (!row) return null;
  if (row.postedBy !== actor.memberId) throw new NotFound("That announcement");
  const zone = (await getChapterSettings(tx)).timeZone;
  const time = (wall: string | null | undefined) =>
    wall ? fromWallClock(wall, zone) : null;
  const posting = row.postAt ?? row.postedAt!;
  const asked = {
    ...columns(input, input.imageFileId ?? null),
    ...windowsOf(
      input,
      bannerOn(input)
        ? {
            from: time(input.bannerFrom) ?? posting,
            until: time(input.bannerUntil)!,
          }
        : null,
      popupOn(input)
        ? {
            from: time(input.popupFrom) ?? posting,
            until: time(input.popupUntil)!,
          }
        : null,
    ),
  };
  return {
    id: row.id,
    created: false as const,
    changed:
      row.postAt?.getTime() !== time(input.postAt)?.getTime() ||
      !isDeepStrictEqual(comparable(asked, posting), comparable(row, posting)),
    posted: row.postedAt !== null,
  };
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
  // Posted before its scheduled time: a window that was held back to that
  // time starts now instead.
  if (row.postAt && row.postAt > row.postedAt!) {
    const early = (from: Date | null) =>
      from && from <= row.postAt! ? row.postedAt! : from;
    await tx
      .update(announcements)
      .set({
        bannerFrom: early(row.bannerFrom),
        popupFrom: early(row.popupFrom),
      })
      .where(eq(announcements.id, row.id));
  }
  const reached = await audienceMembers(tx, row.audience);
  await recordReached(tx, id, reached);
  await notify(
    tx,
    row,
    reached.filter((memberId) => memberId !== row.postedBy),
  );
  return true;
}

/** Remembers who a posted announcement has been for. */
async function recordReached(tx: Database, id: string, memberIds: string[]) {
  if (!memberIds.length) return;
  await tx
    .insert(announcementReached)
    // Each row holds its member's, in the order every other change takes them.
    .values(
      memberIds
        .toSorted()
        .map((memberId) => ({ announcementId: id, memberId })),
    )
    .onConflictDoNothing();
}

/** Tells these members about an announcement that has posted, each only once. */
async function notify(tx: Database, row: Saved, memberIds: string[]) {
  const poster = (await loadMemberNames(tx, [row.postedBy])).get(row.postedBy);
  const name = poster?.name ?? "";
  const important = row.priority === "important";
  // People added later aren't told of a banner or pop-up that has ended.
  const tone = liveTone(row);
  const urgent = tone === "urgent";
  const firstLine = row.text.split("\n")[0]!.trim();
  const execBoard = row.audience.kind === "executive-board";
  await sendNotificationToMembers(tx, memberIds, {
    key: jobKey(row.id),
    category: "announcements",
    kind: "announcement",
    icon: "megaphone",
    text: [
      { text: name, bold: true },
      {
        text: urgent
          ? ` posted an urgent announcement: ${firstLine}`
          : important
            ? ` posted an important announcement: ${firstLine}`
            : " posted an announcement.",
      },
    ],
    href: `/announcements#announcement-${row.id}`,
    // Sent only to members who turned announcement emails on.
    email: {
      subject: `${execBoard ? "Exec board: " : ""}${
        urgent
          ? `Urgent: ${firstLine}`
          : important
            ? `Important announcement from ${name}`
            : `New announcement from ${name}`
      }`,
    },
    // An Urgent banner is what makes it come as push whatever the member
    // chose; the notification keeps the tone for that.
    announcement: {
      tone,
      priority: important ? "important" : "standard",
      popup: row.popupUntil !== null && row.popupUntil > now(),
      execBoard,
    },
  });
}

/** The job that posts a scheduled announcement at its time. */
export const postScheduled: Handler = async ({ payload, db }) => {
  const { announcementId } = z
    .object({ announcementId: z.uuid() })
    .parse(payload);
  const queued = await db.transaction(async (tx) => {
    await publish(tx, announcementId);
    return queuedWorkIn(tx);
  });
  // Its pushes and emails are rows of their own, for a delivery after this one.
  if (queued) await deliverSoon();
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
    // First, since a time that was fine then may have passed by now.
    const already = await alreadyPosted(tx, actor, input);
    if (already) return already;
    const postAt = input.postAt ? await postTime(tx, input.postAt) : null;
    const imageFileId = await checkedImage(tx, actor, input.imageFileId, null);
    const windows = await windowColumns(tx, input, postAt ?? now(), null);
    const [row] = await tx
      .insert(announcements)
      .values({
        ...(input.id ? { id: input.id } : {}),
        ...columns(input, imageFileId),
        ...windows,
        postedBy: actor.memberId,
        postAt,
      })
      // The form's id: posting twice makes one announcement, even when both
      // tries arrive together.
      .onConflictDoNothing()
      .returning({ id: announcements.id });
    if (!row) return (await alreadyPosted(tx, actor, input))!;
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
    return { id: row.id, created: true as const };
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
    // It posted while the form was open: saving would change what members have
    // already, and tell people now, not at the time chosen.
    if (!scheduled && input.postAt) {
      throw new InvalidInput(
        "postAt",
        "It has already been posted, so it can't be scheduled. Open it again to change it.",
      );
    }
    const postAt = input.postAt ? await postTime(tx, input.postAt) : null;
    const imageFileId = await checkedImage(
      tx,
      actor,
      input.imageFileId,
      row.imageFileId,
    );
    const windows = await windowColumns(
      tx,
      input,
      row.postedAt ?? postAt ?? now(),
      row,
    );
    const [edited] = await tx
      .update(announcements)
      .set({
        ...columns(input, imageFileId),
        ...windows,
        ...(scheduled ? { postAt } : { editedAt: now() }),
      })
      .where(eq(announcements.id, row.id))
      .returning();
    let notified = 0;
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
      const { before, reached, added } = await newlyReached(
        tx,
        row,
        edited!.audience,
      );
      await recordReached(tx, row.id, [...new Set([...before, ...reached])]);
      await hideFromOthers(tx, row.id, reached);
      // Whoever adds people knows already, as the poster did.
      const told = added.filter((memberId) => memberId !== actor.memberId);
      await notify(tx, edited!, told);
      notified = told.length;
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
    return { id: row.id, notified };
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
  // `seen` is the version the officer was shown before saying yes.
  input: z.object({ id: z.uuid(), seen: z.string().optional() }),
  permission: "post-announcements",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const row = await managed(tx, actor, input.id);
    if (
      !row.postedAt &&
      input.seen !== undefined &&
      input.seen !== announcementVersion(row)
    ) {
      throw new InvalidInput(
        "seen",
        "Someone changed it just now. Check it again before it posts.",
      );
    }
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

/** How many announcements can be pinned at once. */
export const MAX_PINNED = 3;

export const pinAnnouncement = defineAction({
  name: "announcements.pin",
  input: z.object({ id: z.uuid(), pinned: z.boolean() }),
  permission: "post-announcements",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const row = await managed(tx, actor, input.id);
    if (!row.postedAt) throw new NotFound("That announcement");
    if (input.pinned && !row.pinnedAt) {
      // One at a time, so two officers pinning together can't pass the limit.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('announcement-pins'))`,
      );
      const access = await loadAccess(tx, actor.memberId);
      // Only those the officer can see on Manage announcements count, so a
      // refusal never hints at an executive-board one they can't.
      const pinned = (
        await tx
          .select({
            postedBy: announcements.postedBy,
            audience: announcements.audience,
          })
          .from(announcements)
          .where(isNotNull(announcements.pinnedAt))
      ).filter((r) => mayManage(access, r));
      if (pinned.length >= MAX_PINNED) {
        throw new InvalidInput(
          "pinned",
          "Up to 3 can be pinned. Unpin one first.",
        );
      }
    }
    await tx
      .update(announcements)
      .set({ pinnedAt: input.pinned ? now() : null })
      .where(eq(announcements.id, row.id));
    return { id: row.id, text: row.text, pinned: input.pinned };
  },
  audit: (_input, { id, text, pinned }) => ({
    summary: pinned ? "Pinned an announcement" : "Unpinned an announcement",
    recordType: "announcement",
    recordId: id,
    recordName: text.slice(0, 60),
  }),
});

/**
 * The posted announcements with these ids that the actor's audience includes,
 * for closing a banner or marking a pop-up seen. An id that is gone, not
 * posted, or not for the actor is "not found", so nothing hints that an
 * announcement for the executive board exists. With `some`, ids that are gone
 * or not for the actor are skipped and only a list with none left is refused.
 */
async function reachedBy(
  tx: Database,
  actor: Actor,
  announcementIds: string[],
  has: "banner" | "popup",
  some = false,
): Promise<Saved[]> {
  const rows = await tx
    .select()
    .from(announcements)
    .where(
      and(
        inArray(announcements.id, announcementIds),
        isNotNull(announcements.postedAt),
        isNotNull(
          has === "banner"
            ? announcements.bannerText
            : announcements.popupTitle,
        ),
      ),
    );
  const access = await loadAccess(tx, actor.memberId);
  const reached = rows.filter((r) => reachesMember(access, r.audience));
  if (some ? !reached.length : reached.length !== announcementIds.length) {
    throw new NotFound("That announcement");
  }
  return reached;
}

/** A member closing a banner: closed on every device, and it never comes back. */
export const closeBanner = defineAction({
  name: "announcements.close-banner",
  input: z.object({ announcementId: z.uuid() }),
  permission: "any-member",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const [row] = await reachedBy(tx, actor, [input.announcementId], "banner");
    await tx
      .insert(announcementDismissals)
      .values({
        announcementId: row!.id,
        memberId: actor.memberId,
        bannerClosedAt: now(),
      })
      .onConflictDoUpdate({
        target: [
          announcementDismissals.announcementId,
          announcementDismissals.memberId,
        ],
        // A banner already closed keeps the time it was.
        set: {
          bannerClosedAt: sql`coalesce(${announcementDismissals.bannerClosedAt}, ${now().toISOString()}::timestamptz)`,
        },
      });
    return { id: row!.id, text: row!.text };
  },
  audit: (_input, { id, text }) => ({
    summary: "Closed an announcement's banner",
    recordType: "announcement",
    recordId: id,
    recordName: text.slice(0, 60),
  }),
});

/**
 * A member closing the pop-up window: every pop-up in it is seen, on every
 * device, whether or not they paged to it, so each shows only once.
 */
export const markPopupsSeen = defineAction({
  name: "announcements.mark-popups-seen",
  input: z.object({
    announcementIds: z.array(z.uuid()).min(1).max(50),
  }),
  permission: "any-member",
  feature: "announcements",
  run: async ({ tx, actor, input }) => {
    const ids = [...new Set(input.announcementIds)];
    // One pop-up deleted or ended for them since the page loaded must not leave
    // the others to show again.
    const rows = await reachedBy(tx, actor, ids, "popup", true);
    await tx
      .insert(announcementDismissals)
      .values(
        rows.map((r) => ({
          announcementId: r.id,
          memberId: actor.memberId,
          popupSeenAt: now(),
        })),
      )
      .onConflictDoUpdate({
        target: [
          announcementDismissals.announcementId,
          announcementDismissals.memberId,
        ],
        // A pop-up already seen keeps the time it was.
        set: {
          popupSeenAt: sql`coalesce(${announcementDismissals.popupSeenAt}, ${now().toISOString()}::timestamptz)`,
        },
      });
    return rows.map((r) => ({ id: r.id, text: r.text }));
  },
  audit: (_input, rows) =>
    rows.map(({ id, text }) => ({
      summary: "Saw an announcement's pop-up",
      recordType: "announcement",
      recordId: id,
      recordName: text.slice(0, 60),
    })),
});
