import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { isClockTime, isWakingWindow } from "../../lib/waking-hours.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  eventCarRiders,
  eventSignUps,
  eventWaitlist,
} from "../db/schema.ts";
import {
  canEditEvent,
  canSeeEvent,
  getEvent,
  isFull,
  mayJoinEvent,
  signUpWindow,
  type EventDetail,
  upcomingPlaces,
  NOT_ON_CALENDAR,
} from "../events.ts";
import { queueMemberCopy } from "../google/member-copies.ts";
import { holdMembership, lockMembers } from "../members/lock.ts";
import {
  followEventChat,
  followEventChats,
  type ListChange,
} from "../messages/event-chats.ts";
import { loadMemberNames } from "../members/name.ts";
import { sendNotification } from "../notifications/send.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  fillSpot,
  getWaitlistSettings,
  giveUpPlace,
  leaveForSignUpList,
  loadWaitlist,
  lockEvent,
  MAX_HOLD_HOURS,
  putOnList,
  takeHeldSpot,
  WAITLIST_SETTING_ROWS,
  waitlistClosesAt,
  waitingOn,
} from "../waitlist.ts";
import { removeCar } from "./carpools.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { eventRefusal } from "./event-refusal.ts";
import { refuseChangedSince } from "./changed-since.ts";

// Joining and leaving a full event's waiting list, answering a spot held for
// the member, and changing the sign-up list as someone who can edit the
// event. Each locks the event's row first, so the spots are counted once.

const FEATURE = "waiting-list";

const forEvent = z.object({ eventId: z.uuid() });

/** The event, locked; not found when it's gone. */
async function lockedEvent(tx: Database, eventId: string) {
  await lockEvent(tx, eventId);
  const event = await getEvent(tx, eventId);
  if (!event) throw new NotFound("That event");
  return event;
}

/** For an answer that would say the event is there: not found for someone who can't see it. */
async function requireSeeing(tx: Database, actor: Actor, event: EventDetail) {
  if (!canSeeEvent(await loadAccess(tx, actor.memberId), event)) {
    throw new NotFound("That event");
  }
}

/** The event, locked, refusing anyone who may not edit it. */
async function forChangingList(tx: Database, actor: Actor, eventId: string) {
  const event = await lockedEvent(tx, eventId);
  const access = await loadAccess(tx, actor.memberId);
  if (!canEditEvent(access, event)) throw eventRefusal(access, event);
  // Placeholder copy, not yet worded by the designer.
  if (event.cancelled) throw new InvalidInput("", "This event was cancelled.");
  // Closing settles who came and their credit, so the list stays as it was.
  if (event.closedAt) throw new InvalidInput("", "This event is closed.");
  if (event.suggestion) throw new InvalidInput("", NOT_ON_CALENDAR);
  return event;
}

/**
 * Takes the member off the event's sign-up list: their sign-up is marked
 * cancelled, and they're out of the carpools, their riders told. Changes
 * nothing for someone not on it. The caller holds the event's row lock and
 * gives the spot on (fillSpot), which takes them out of its chat too.
 */
export async function takeOffSignUpList(
  tx: Database,
  event: Pick<EventDetail, "id" | "title" | "signedUpIds">,
  memberId: string,
): Promise<boolean> {
  if (!event.signedUpIds.includes(memberId)) return false;
  await tx
    .update(eventSignUps)
    .set({ cancelledAt: now() })
    .where(
      and(
        eq(eventSignUps.eventId, event.id),
        eq(eventSignUps.memberId, memberId),
      ),
    );
  await removeCar(tx, event.id, memberId, event.title);
  await tx
    .delete(eventCarRiders)
    .where(
      and(
        eq(eventCarRiders.eventId, event.id),
        eq(eventCarRiders.memberId, memberId),
      ),
    );
  await queueMemberCopy(tx, event.id, memberId);
  return true;
}

/**
 * Gives up the member's places at every event still to come, as cancelling
 * each one does: their spot goes to the next person waiting, and they leave
 * the waiting lists. It's for someone leaving the chapter, so locked sign-ups
 * don't keep them on, and nobody can sign them up again until the caller's
 * change is saved.
 */
export async function leaveUpcomingEvents(tx: Database, memberId: string) {
  const changes: ListChange[] = [];
  // Events are locked before the member, as signing up does, so the two never
  // wait on each other.
  await leaveEach(tx, memberId, changes);
  await lockMembers(tx, [memberId]);
  // A sign-up that was being saved until the member was held.
  await leaveEach(tx, memberId, changes);
  await followEventChats(tx, changes);
}

async function leaveEach(
  tx: Database,
  memberId: string,
  changes: ListChange[],
) {
  for (const { id } of await upcomingPlaces(tx, memberId)) {
    const event = await lockedEvent(tx, id);
    await giveUpPlace(tx, id, memberId, "event-page", changes);
    if (await takeOffSignUpList(tx, event, memberId))
      await fillSpot(tx, id, changes);
  }
}

export const joinWaitlist = defineAction({
  name: "events.join-waitlist",
  input: forEvent.extend({ askFirst: z.boolean().default(false) }),
  // Anyone the event lets sign up; checked below.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await lockedEvent(tx, input.eventId);
    const access = await loadAccess(tx, actor.memberId);
    if (!canSeeEvent(access, event)) throw new NotFound("That event");
    if (!mayJoinEvent(access, event)) throw new Forbidden();
    // Placeholder copy below, not yet worded by the designer.
    if (event.cancelled)
      throw new InvalidInput("", "This event was cancelled.");
    if (event.signedUpIds.includes(actor.memberId)) {
      throw new InvalidInput("", "You're already signed up.");
    }
    const at = now();
    const window = signUpWindow(event, at);
    if (window.state === "not-open") {
      throw new InvalidInput("", "Sign-ups haven't opened yet.");
    }
    if (window.state === "locked" || at >= waitlistClosesAt(event)) {
      throw new InvalidInput("", "Sign-ups are locked.");
    }
    const list = await loadWaitlist(tx, event.id);
    const place = list.findIndex((w) => w.memberId === actor.memberId);
    // Joining again is safe: a retry finds them in line.
    if (place >= 0) {
      return {
        id: event.id,
        title: event.title,
        joined: false,
        place: place + 1,
      };
    }
    // They can be removed from the chapter while this is on its way.
    if (!(await holdMembership(tx, [actor.memberId])).length) {
      throw new Forbidden();
    }
    if (!isFull(event)) {
      throw new InvalidInput("", "This event has room. Sign up instead.");
    }
    const { askFirst } = await getWaitlistSettings(tx);
    await tx.insert(eventWaitlist).values({
      eventId: event.id,
      memberId: actor.memberId,
      // The choice counts only while the chapter lets members make it.
      askFirst: askFirst && input.askFirst,
    });
    return {
      id: event.id,
      title: event.title,
      joined: true,
      place: list.length + 1,
    };
  },
  audit: (_input, r) =>
    r.joined
      ? {
          summary: "Joined an event's waiting list",
          recordType: "event",
          recordId: r.id,
          recordName: r.title,
        }
      : null,
});

export const leaveWaitlist = defineAction({
  name: "events.leave-waitlist",
  input: forEvent,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await lockedEvent(tx, input.eventId);
    // Whoever is waiting can leave even once they can't see the event, but
    // learns no more about it.
    const sees = canSeeEvent(await loadAccess(tx, actor.memberId), event);
    // Offered a spot since their page loaded: leaving the line isn't a no to
    // that, so they decide on it first.
    const place = waitingOn(
      { ...event, cancelled: event.cancelled !== null },
      await loadWaitlist(tx, event.id),
      actor.memberId,
      now(),
    );
    if (sees && place?.kind === "held") {
      throw new InvalidInput(
        "",
        "A spot is held for you now. Decline it if you don't want it.",
      );
    }
    const { was } = await giveUpPlace(
      tx,
      event.id,
      actor.memberId,
      "event-page",
    );
    if (was === "none") {
      if (!sees) throw new NotFound("That event");
      // Moved in since their page loaded, so there was no place to leave.
      if (event.signedUpIds.includes(actor.memberId)) {
        throw new InvalidInput(
          "",
          "You're signed up now, because a spot opened. Cancel your sign-up if you can't come.",
        );
      }
    }
    return {
      id: event.id,
      title: sees ? event.title : null,
      left: was !== "none",
    };
  },
  audit: (_input, r) =>
    r.left
      ? {
          summary: "Left an event's waiting list",
          recordType: "event",
          recordId: r.id,
          recordName: r.title ?? "An event",
        }
      : null,
});

export const acceptSpot = defineAction({
  name: "events.accept-spot",
  input: forEvent,
  // Only the member the spot is held for; checked below.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await lockedEvent(tx, input.eventId);
    // Accepting again is safe: a retry finds the member signed up and
    // changes nothing.
    if (event.signedUpIds.includes(actor.memberId)) {
      return { id: event.id, title: event.title };
    }
    if (!(await takeHeldSpot(tx, event.id, actor.memberId, "event-page"))) {
      await requireSeeing(tx, actor, event);
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "This spot isn't held for you anymore.");
    }
    return { id: event.id, title: event.title };
  },
  audit: (_input, r) => ({
    summary: "Accepted a spot held on an event's waiting list",
    recordType: "event",
    recordId: r.id,
    recordName: r.title,
  }),
});

export const declineSpot = defineAction({
  name: "events.decline-spot",
  input: forEvent,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await lockedEvent(tx, input.eventId);
    const [entry] = await tx
      .select({ offeredAt: eventWaitlist.offeredAt })
      .from(eventWaitlist)
      .where(
        and(
          eq(eventWaitlist.eventId, event.id),
          eq(eventWaitlist.memberId, actor.memberId),
        ),
      );
    if (!entry?.offeredAt) {
      await requireSeeing(tx, actor, event);
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "No spot is held for you.");
    }
    await giveUpPlace(tx, event.id, actor.memberId, "event-page");
    return { id: event.id, title: event.title };
  },
  audit: (_input, r) => ({
    summary: "Declined a spot held on an event's waiting list",
    recordType: "event",
    recordId: r.id,
    recordName: r.title,
  }),
});

/**
 * Someone who can edit the event signs members up, at any time, even past
 * the limit or after sign-ups lock. A member on the waiting list leaves it.
 * Each is told, unless they added themselves.
 */
export const addToEventList = defineAction({
  name: "events.add-to-list",
  input: forEvent.extend({
    memberIds: z.array(z.uuid()).min(1).max(200),
  }),
  // The event's organiser, its chairs and anyone who can create events;
  // checked below.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await forChangingList(tx, actor, input.eventId);
    const ids = [...new Set(input.memberIds)];
    const found = await holdMembership(tx, ids);
    if (found.length !== ids.length) throw new NotFound("That member");
    const adding = ids.filter((id) => !event.signedUpIds.includes(id));
    const { timeZone } = await getChapterSettings(tx);
    const day = formatChapterTime(event.starts, timeZone, "EEE, MMM d");
    const by = (await loadMemberNames(tx, [actor.memberId])).get(
      actor.memberId,
    );
    const at = now();
    for (const memberId of adding) {
      await leaveForSignUpList(tx, event.id, memberId);
      await putOnList(tx, event.id, memberId);
      if (memberId === actor.memberId) continue;
      await sendNotification(tx, {
        key: `added-to-list:${event.id}:${memberId}:${at.getTime()}`,
        memberId,
        category: "events",
        kind: "sign-up-confirmed",
        icon: "circle-check",
        text: [
          { text: by?.name ?? "An organiser", bold: true },
          { text: " signed you up for " },
          { text: event.title, bold: true },
          { text: ` on ${day}.` },
        ],
        href: `/events/${event.id}`,
        email: { subject: `You're signed up for ${event.title}, ${day}` },
      });
    }
    await followEventChat(tx, event.id, adding);
    // Spots held for anyone added are theirs now, so nothing opens.
    return { id: event.id, title: event.title, added: adding.length };
  },
  audit: (_input, r) =>
    r.added > 0
      ? {
          summary:
            r.added === 1
              ? "Added someone to an event's list"
              : `Added ${r.added} people to an event's list`,
          recordType: "event",
          recordId: r.id,
          recordName: r.title,
        }
      : null,
});

/**
 * Someone who can edit the event takes a member off its list, at any time.
 * The member is told, and their spot goes to the next person waiting while
 * sign-ups are open.
 */
export const removeFromEventList = defineAction({
  name: "events.remove-from-list",
  input: forEvent.extend({ memberId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await forChangingList(tx, actor, input.eventId);
    const removed = await takeOffSignUpList(tx, event, input.memberId);
    if (removed && input.memberId !== actor.memberId) {
      const { timeZone } = await getChapterSettings(tx);
      const day = formatChapterTime(event.starts, timeZone, "EEE, MMM d");
      const by = (await loadMemberNames(tx, [actor.memberId])).get(
        actor.memberId,
      );
      await sendNotification(tx, {
        key: `taken-off-list:${event.id}:${input.memberId}:${now().getTime()}`,
        memberId: input.memberId,
        category: "events",
        kind: "taken-off-list",
        icon: "calendar-x",
        // Placeholder copy, not yet worded by the designer.
        text: [
          { text: by?.name ?? "An organiser", bold: true },
          { text: " took you off the list for " },
          { text: event.title, bold: true },
          { text: ` on ${day}.` },
        ],
        href: `/events/${event.id}`,
        // Placeholder copy, not yet worded by the designer.
        email: { subject: `You're off the list for ${event.title}, ${day}` },
      });
    }
    if (removed) await fillSpot(tx, event.id);
    return { id: event.id, title: event.title, removed };
  },
  audit: (_input, r) =>
    r.removed
      ? {
          summary: "Took someone off an event's list",
          recordType: "event",
          recordId: r.id,
          recordName: r.title,
        }
      : null,
});

const clock = z.string().refine(isClockTime, "Enter a time like 08:00.");
const HOLD_ERROR = "Enter a hold from 1 to 48 hours.";

const waitlistSettings = z.object({
  askFirst: z.boolean().optional(),
  holdHours: z
    .number(HOLD_ERROR)
    .min(1, HOLD_ERROR)
    .max(MAX_HOLD_HOURS, HOLD_ERROR)
    .optional(),
  waking: z
    .object({ start: clock, end: clock })
    .refine(isWakingWindow, "Enter an end time after the start time.")
    .optional(),
});

/**
 * The chapter's waiting-list rules: whether members may choose "Ask me
 * first", and how long a held spot waits, counting only waking hours. Holds
 * made from then on use them.
 */
export const saveWaitlistSettings = defineAction({
  name: "chapter-settings.waiting-list",
  // Only the settings that change, with what the page showed for them, so a
  // page that's out of date can't undo someone else's change.
  input: waitlistSettings.extend({ loaded: waitlistSettings.optional() }),
  permission: "change-chapter-settings",
  feature: FEATURE,
  run: async ({ tx, input: { loaded, ...input } }) => {
    refuseChangedSince(input, loaded, await getWaitlistSettings(tx));
    const rows: { name: string; value: string }[] = [];
    if (input.askFirst !== undefined) {
      rows.push({
        name: WAITLIST_SETTING_ROWS.askFirst,
        value: String(input.askFirst),
      });
    }
    if (input.holdHours !== undefined) {
      rows.push({
        name: WAITLIST_SETTING_ROWS.holdHours,
        value: String(input.holdHours),
      });
    }
    if (input.waking) {
      rows.push(
        { name: WAITLIST_SETTING_ROWS.wakingStart, value: input.waking.start },
        { name: WAITLIST_SETTING_ROWS.wakingEnd, value: input.waking.end },
      );
    }
    for (const { name, value } of rows) {
      await tx
        .insert(chapterSettings)
        .values({ name, value })
        .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    }
    return input;
  },
  audit: () => ({
    summary: "Changed the waiting-list settings",
    recordType: "chapter-settings",
    recordId: "events",
    recordName: "Events",
  }),
});
