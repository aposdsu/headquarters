import { and, eq, isNull, lt, or } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { eventMinutes, members } from "./db/schema.ts";
import {
  canLinkMinutes,
  hearsOfMinutes,
  hasMinutesOn,
  MINUTES_FEATURES,
  tellOfMinutes,
} from "./event-minutes.ts";
import { getEvent, type EventDetail } from "./events.ts";
import { isOnForAnyone } from "./features/check.ts";
import { queuedWorkIn } from "./jobs/outbox.ts";
import { sendNotification } from "./notifications/send.ts";
import { loadAccess } from "./permissions/check.ts";
import { holdersOf } from "./permissions/last-admin.ts";
import type { LinkToCheck } from "./shared-files/daily-check.ts";

// The daily check's part for minutes: a Doc that changed is news for everyone
// who can see its event, and one that stopped opening for whoever linked it.

type Linked = typeof eventMinutes.$inferSelect;

/** Every event's minutes, for the daily check; none while the feature is off. */
export async function minutesToCheck(db: Database): Promise<LinkToCheck[]> {
  for (const feature of MINUTES_FEATURES) {
    if (!(await isOnForAnyone(db, feature))) return [];
  }
  const linked = await db
    .select()
    .from(eventMinutes)
    .orderBy(eventMinutes.linkedAt);
  return linked.map((minutes) => ({
    url: minutes.url,
    driveFileId: minutes.driveFileId,
    resourceKey: minutes.resourceKey,
    save: (found) =>
      db.transaction((tx) =>
        found.opens === "yes"
          ? saveOpen(tx, minutes, found.modifiedAt)
          : saveGone(tx, minutes),
      ),
  }));
}

/** The minutes that were checked, unless the event's were changed meanwhile. */
const same = (minutes: Linked) =>
  and(
    eq(eventMinutes.eventId, minutes.eventId),
    eq(eventMinutes.driveFileId, minutes.driveFileId),
  );

async function saveOpen(
  tx: Database,
  minutes: Linked,
  modifiedAt: Date | null,
): Promise<boolean> {
  await tx
    .update(eventMinutes)
    .set({ checkedAt: now(), unavailableAt: null })
    .where(same(minutes));
  if (!modifiedAt) return false;
  // Only the sweep that saves the newer time tells anyone.
  const [newer] = await tx
    .update(eventMinutes)
    .set({ fileModifiedAt: modifiedAt })
    .where(
      and(
        same(minutes),
        or(
          isNull(eventMinutes.fileModifiedAt),
          lt(eventMinutes.fileModifiedAt, modifiedAt),
        ),
      ),
    )
    .returning({ eventId: eventMinutes.eventId });
  // With no time before this one, HQ can't say the Doc changed.
  if (!newer || !minutes.fileModifiedAt) return false;
  const event = await getEvent(tx, minutes.eventId);
  if (!event) return false;
  await tellOfMinutes(
    tx,
    event,
    "updated",
    `${minutes.driveFileId}:${modifiedAt.toISOString()}`,
  );
  return queuedWorkIn(tx);
}

async function saveGone(tx: Database, minutes: Linked): Promise<boolean> {
  const at = now();
  await tx.update(eventMinutes).set({ checkedAt: at }).where(same(minutes));
  // Only the sweep that marks it tells anyone.
  const [marked] = await tx
    .update(eventMinutes)
    .set({ unavailableAt: at })
    .where(and(same(minutes), isNull(eventMinutes.unavailableAt)))
    .returning({ name: eventMinutes.name });
  const event = marked && (await getEvent(tx, minutes.eventId));
  if (!event) return false;
  for (const memberId of await whoFixesIt(
    tx,
    event,
    minutes.linkedByMemberId,
  )) {
    await sendNotification(tx, {
      // The time is in the key, so a Doc that breaks again tells them again.
      key: `minutes-stopped-opening:${event.id}:${at.toISOString()}:${memberId}`,
      memberId,
      category: "events",
      kind: "file-stopped-opening",
      icon: "circle-alert",
      text: [
        { text: marked.name, bold: true },
        {
          text: " stopped opening. Fix its sharing in Drive, or change the minutes.",
        },
      ],
      href: `/events/${event.id}`,
      email: { subject: `${marked.name} stopped opening` },
    });
  }
  return queuedWorkIn(tx);
}

/**
 * Whoever linked the minutes, while they can still change them. Once they've
 * left the chapter or lost that right, everyone who manages shared files and
 * can see the event.
 */
async function whoFixesIt(
  tx: Database,
  event: EventDetail,
  linkerId: string | null,
): Promise<string[]> {
  const inChapter = new Set(
    (
      await tx
        .select({ id: members.id })
        .from(members)
        .where(isNull(members.removedAt))
    ).map((m) => m.id),
  );
  if (linkerId && inChapter.has(linkerId)) {
    const access = await loadAccess(tx, linkerId);
    if (canLinkMinutes(access, event) && (await hasMinutesOn(tx, access))) {
      return [linkerId];
    }
  }
  const told: string[] = [];
  for (const id of await holdersOf(tx, "manage-shared-files")) {
    if (inChapter.has(id) && (await hearsOfMinutes(tx, event, id))) {
      told.push(id);
    }
  }
  return told;
}
