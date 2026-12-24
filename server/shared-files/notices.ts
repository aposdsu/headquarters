import { and, asc, desc, eq, gt, inArray, isNull, like } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  members,
  notifications,
  sharedFileFolders,
  sharedFiles,
} from "../db/schema.ts";
import { whoHas } from "../features/check.ts";
import { transactionThenDeliver, type Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import { slotFor } from "../jobs/slots.ts";
import { loadMemberNames } from "../members/name.ts";
import {
  sendNotifications,
  type NewNotification,
} from "../notifications/send.ts";

// Telling members about new shared files. The files one person adds within an
// hour of the first are one group, told of in one notification.

export const FILE_NOTICE_KIND = "file-added";

const GROUP_MS = 60 * 60 * 1000;

// How long HQ waits for the same person's next file before telling anyone.
// Adding one after another takes a minute or two each, so five minutes keeps
// them together; a single file waits 5 to 20 minutes, to the next slot.
const QUIET_MS = 5 * 60 * 1000;

const noticeSlot = (addedAt: Date) =>
  slotFor("deadline", new Date(addedAt.getTime() + QUIET_MS));

/** When a file added now by this member joins a group: that group's start. */
export async function noticeGroup(
  tx: Database,
  adderId: string,
  addedAt: Date,
): Promise<Date> {
  const [open] = await tx
    .select({ at: sharedFiles.noticeGroupAt })
    .from(sharedFiles)
    .where(
      and(
        eq(sharedFiles.addedByMemberId, adderId),
        gt(sharedFiles.noticeGroupAt, new Date(addedAt.getTime() - GROUP_MS)),
      ),
    )
    .orderBy(desc(sharedFiles.noticeGroupAt))
    .limit(1);
  return open?.at ?? addedAt;
}

/** Books the telling. Files due in the same slot share one job. */
export async function scheduleFileNotice(
  tx: Database,
  file: { adderId: string; groupAt: Date; addedAt: Date },
): Promise<void> {
  const slot = noticeSlot(file.addedAt);
  const payload = {
    adderId: file.adderId,
    groupAt: file.groupAt.toISOString(),
    slot: slot.toISOString(),
  };
  await scheduleJob(tx, getQStash(), {
    key: `${FILE_NOTICE_KIND}:${payload.adderId}:${payload.groupAt}:${payload.slot}`,
    kind: FILE_NOTICE_KIND,
    payload,
    timing: "deadline",
    due: slot,
  });
}

const Payload = z.object({
  adderId: z.uuid(),
  groupAt: z.iso.datetime(),
  slot: z.iso.datetime(),
});

type Listed = {
  name: string;
  slug: string | null;
  folderSlug: string | null;
};

/** The words for the files one member hasn't been told of. */
function noticeOf(adder: string, files: Listed[]) {
  const [first] = files;
  const one = files.length === 1;
  const sameFolder = files.every((f) => f.folderSlug === first!.folderSlug);
  // Placeholder copy for more than one file, not yet worded by the designer.
  const what = one ? first!.name : `${files.length} files`;
  return {
    text: [
      { text: adder, bold: true },
      { text: " added " },
      { text: what, bold: true },
      { text: " to shared files" },
    ],
    href: one
      ? `/files?file=${first!.slug}`
      : sameFolder && first!.folderSlug
        ? `/files/${first!.folderSlug}`
        : "/files",
    email: {
      subject: `${what} ${one ? "was" : "were"} added to shared files`,
    },
  };
}

/**
 * The job that tells members of a group's files. Each file books one, so only
 * the last one's has anything to do; a second run finds nothing left to tell.
 */
export const sendFileNotice: Handler = async ({ payload, db }) => {
  const { adderId, groupAt, slot } = Payload.parse(payload);
  await transactionThenDeliver(db, async (tx) => {
    // Held, so two runs at once tell of them once.
    const files = await tx
      .select({
        id: sharedFiles.id,
        name: sharedFiles.name,
        slug: sharedFiles.slug,
        folderSlug: sharedFileFolders.slug,
        addedAt: sharedFiles.addedAt,
        announcedAt: sharedFiles.announcedAt,
        unavailableAt: sharedFiles.unavailableAt,
      })
      .from(sharedFiles)
      .leftJoin(
        sharedFileFolders,
        eq(sharedFileFolders.id, sharedFiles.folderId),
      )
      .where(
        and(
          eq(sharedFiles.addedByMemberId, adderId),
          eq(sharedFiles.noticeGroupAt, new Date(groupAt)),
        ),
      )
      .orderBy(asc(sharedFiles.addedAt))
      .for("update", { of: sharedFiles });
    const waiting = files.filter((f) => !f.announcedAt);
    if (waiting.length === 0) return;
    // One added since has a later job, which tells of them all.
    if (waiting.some((f) => noticeSlot(f.addedAt) > new Date(slot))) return;

    const at = now();
    await tx
      .update(sharedFiles)
      .set({ announcedAt: at })
      .where(
        inArray(
          sharedFiles.id,
          waiting.map((f) => f.id),
        ),
      );
    // Nobody can open one that no longer opens, so it isn't counted.
    if (waiting.every((f) => f.unavailableAt)) return;
    const openable = files.filter((f) => !f.unavailableAt);

    // Every member can open every file, while Shared files is on for them.
    const has = await whoHas(tx, "shared-files");
    if (!has) return;
    const current = await tx
      .select({ id: members.id })
      .from(members)
      .where(isNull(members.removedAt))
      .orderBy(asc(members.id));
    const prefix = `files-added:${adderId}:${groupAt}`;
    const lines = await tx
      .select({
        id: notifications.id,
        memberId: notifications.memberId,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.kind, FILE_NOTICE_KIND),
          like(notifications.key, `${prefix}:%`),
        ),
      )
      .orderBy(asc(notifications.memberId))
      .for("update");
    const linesOf = Map.groupBy(lines, (l) => l.memberId);
    const adder =
      (await loadMemberNames(tx, [adderId])).get(adderId)?.name ?? "Someone";

    const made: NewNotification[] = [];
    for (const { id: memberId } of current) {
      if (!has(memberId)) continue;
      const mine = linesOf.get(memberId) ?? [];
      const readTo = Math.max(0, ...mine.map((l) => l.readAt?.getTime() ?? 0));
      const news = openable.filter(
        (f) => (f.announcedAt ?? at).getTime() > readTo,
      );
      if (news.length === 0) continue;
      const words = noticeOf(adder, news);
      const unread = mine.find((l) => !l.readAt);
      if (unread) {
        await tx
          .update(notifications)
          .set({ parts: words.text, href: words.href })
          .where(eq(notifications.id, unread.id));
        continue;
      }
      made.push({
        ...words,
        key: mine.length
          ? `${prefix}:${memberId}:${slot}`
          : `${prefix}:${memberId}`,
        memberId,
        category: "announcements",
        kind: FILE_NOTICE_KIND,
        icon: "folder",
        // Push and email go once for the group.
        quiet: mine.length > 0,
      });
    }
    await sendNotifications(tx, made);
  });
};
