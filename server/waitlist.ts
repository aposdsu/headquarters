import { UUID_SOURCE } from "../lib/uuid.ts";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { durationInWords } from "../lib/duration.ts";
import {
  clockWords,
  isWakingWindow,
  nextWaking,
  wakingDeadline,
  type WakingHours,
} from "../lib/waking-hours.ts";
import { scheduleAttendanceNotices } from "./attendance-notices.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  chapterSettings,
  emailSends,
  events,
  eventSignUps,
  eventWaitlist,
  members,
  notifications,
  outbox,
  scheduledJob,
} from "./db/schema.ts";
import {
  canSeeEvent,
  getEvent,
  mayJoinEvent,
  type EventDetail,
} from "./events.ts";
import { isOnForAnyone } from "./features/check.ts";
import { queueMemberCopy } from "./google/member-copies.ts";
import { followEventChat, type ListChange } from "./messages/event-chats.ts";
import { deliverSoon, queuedWorkIn, type Handler } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { scheduleJob } from "./jobs/schedule.ts";
import { slotFor } from "./jobs/slots.ts";
import { missedOne, reachedOne } from "./notifications/model.ts";
import { sendNotification } from "./notifications/send.ts";
import { loadAccess } from "./permissions/check.ts";
import { allIn } from "./in-turn.ts";

// The waiting list of a full event. A spot that opens goes to the next member
// waiting, until sign-ups close. When the chapter lets members choose "Ask me
// first", a member who chose it is offered the spot instead and holds it for
// a few waking hours. Every change that frees or takes a spot holds the
// event's row lock first (lockEvent), so two changes at once can't put the
// event over its limit. The actions are in server/actions/waitlist.ts.

export type WaitlistSettings = {
  /** Members joining may choose to be asked before they're moved in. */
  askFirst: boolean;
  /** How long a held spot waits for its answer, counting waking hours only. Fractional: 1.5 is 1 hour 30 minutes. */
  holdHours: number;
  /** The hours of the day a hold counts, in the chapter's time zone. */
  waking: WakingHours;
};

export const WAITLIST_SETTING_DEFAULTS: Readonly<WaitlistSettings> = {
  askFirst: false,
  holdHours: 3,
  waking: { start: "08:00", end: "22:00" },
};

/** Each setting's row in chapter_settings. */
export const WAITLIST_SETTING_ROWS = {
  askFirst: "waitlistAskFirst",
  holdHours: "waitlistHoldHours",
  wakingStart: "wakingHoursStart",
  wakingEnd: "wakingHoursEnd",
} as const;

/** The longest hold the settings allow, in waking hours. */
export const MAX_HOLD_HOURS = 48;

export async function getWaitlistSettings(
  db: Database,
): Promise<WaitlistSettings> {
  const rows = new Map(
    (
      await db
        .select()
        .from(chapterSettings)
        .where(
          inArray(chapterSettings.name, Object.values(WAITLIST_SETTING_ROWS)),
        )
    ).map((r) => [r.name, r.value]),
  );
  const hours = Number(rows.get(WAITLIST_SETTING_ROWS.holdHours));
  const waking = {
    start: rows.get(WAITLIST_SETTING_ROWS.wakingStart) ?? "",
    end: rows.get(WAITLIST_SETTING_ROWS.wakingEnd) ?? "",
  };
  return {
    askFirst: rows.get(WAITLIST_SETTING_ROWS.askFirst) === "true",
    holdHours:
      hours >= 1 && hours <= MAX_HOLD_HOURS
        ? hours
        : WAITLIST_SETTING_DEFAULTS.holdHours,
    waking: isWakingWindow(waking) ? waking : WAITLIST_SETTING_DEFAULTS.waking,
  };
}

/** What choosing "Ask me first" means, while the chapter lets members choose. */
export function askFirstHint(settings: WaitlistSettings): string | null {
  if (!settings.askFirst) return null;
  const { start, end } = settings.waking;
  const hours = durationInWords(Math.round(settings.holdHours * 60));
  return `The app holds the spot for you for ${hours}, counting only ${clockWords(start)} to ${clockWords(end)}. In the last 3 hours before sign-ups lock, you're moved in at once.`;
}

/**
 * When the waiting list stops moving people in: when sign-ups lock, or the
 * event's start when it has no lock time.
 */
export function waitlistClosesAt(
  event: Pick<EventDetail, "signUpsLockAt" | "starts">,
): Date {
  return event.signUpsLockAt ?? event.starts;
}

/**
 * Whether the waiting list closes within 3 hours of `at`, whatever the hold
 * length. Nobody is asked first then: everyone is moved straight in.
 */
export function closesSoon(
  event: Pick<EventDetail, "signUpsLockAt" | "starts">,
  at: Date,
): boolean {
  return waitlistClosesAt(event).getTime() - at.getTime() <= 3 * 60 * 60 * 1000;
}

export type WaitlistEntry = {
  memberId: string;
  joinedAt: Date;
  askFirst: boolean;
  /** When the spot held for them was offered, while one is. */
  offeredAt: Date | null;
  /** Until when the spot is held for them, while one is. */
  holdUntil: Date | null;
};

/** Everyone waiting for the event, first in line first. */
export async function loadWaitlist(
  db: Database,
  eventId: string,
): Promise<WaitlistEntry[]> {
  return (await loadWaitlists(db, [eventId])).get(eventId) ?? [];
}

/** Everyone waiting for each of these events, first in line first. */
export async function loadWaitlists(
  db: Database,
  eventIds: string[],
): Promise<Map<string, WaitlistEntry[]>> {
  const lists = new Map<string, WaitlistEntry[]>();
  if (eventIds.length === 0) return lists;
  const rows = await db
    .select({
      eventId: eventWaitlist.eventId,
      memberId: eventWaitlist.memberId,
      joinedAt: eventWaitlist.joinedAt,
      askFirst: eventWaitlist.askFirst,
      offeredAt: eventWaitlist.offeredAt,
      holdUntil: eventWaitlist.holdUntil,
    })
    .from(eventWaitlist)
    .where(inArray(eventWaitlist.eventId, eventIds))
    .orderBy(asc(eventWaitlist.joinedAt), asc(eventWaitlist.memberId));
  for (const { eventId, ...entry } of rows) {
    const list = lists.get(eventId);
    if (list) list.push(entry);
    else lists.set(eventId, [entry]);
  }
  return lists;
}

/** Where one member stands on an event's waiting list. */
export type Standing =
  | { kind: "none" }
  | { kind: "waiting"; place: number; askFirst: boolean }
  | { kind: "held"; holdUntil: Date };

export function standingOf(list: WaitlistEntry[], memberId: string): Standing {
  const i = list.findIndex((w) => w.memberId === memberId);
  if (i < 0) return { kind: "none" };
  const entry = list[i]!;
  if (entry.holdUntil) return { kind: "held", holdUntil: entry.holdUntil };
  return { kind: "waiting", place: i + 1, askFirst: entry.askFirst };
}

/**
 * Where a member waits for a spot while the list still moves: their place in
 * line, or until when a spot is held for them. Not a sign-up: only one of
 * those counts for credit, reminders and carpools.
 */
export type Waiting =
  { kind: "waiting"; place: number } | { kind: "held"; until: Date };

/** The member's place, or null once it's gone: they left, or the list closed. */
export function waitingOn(
  event: Pick<EventDetail, "signUpsLockAt" | "starts" | "closedAt"> & {
    cancelled: boolean;
  },
  list: WaitlistEntry[],
  memberId: string,
  at: Date,
): Waiting | null {
  if (event.cancelled || event.closedAt || at >= waitlistClosesAt(event)) {
    return null;
  }
  const standing = standingOf(list, memberId);
  if (standing.kind === "waiting") {
    return { kind: "waiting", place: standing.place };
  }
  // A hold that ran out is over, whether or not its job has run.
  return standing.kind === "held" && standing.holdUntil > at
    ? { kind: "held", until: standing.holdUntil }
    : null;
}

/** Locks the event's row, so changes to its spots happen one at a time. */
export async function lockEvent(tx: Database, eventId: string) {
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, eventId))
    .for("update");
}

/** The job that passes on a spot nobody answered for, at the end of its hold. */
export const HOLD_KIND = "spot-opened";

/** One member's hold job for the event; a new offer replaces the old one. */
function holdJobKey(eventId: string, memberId: string) {
  return `waitlist-hold:${eventId}:${memberId}`;
}

/**
 * Takes away the member's hold job, and the record of an earlier one, so
 * the key is free for their next offer. A call QStash still makes for it
 * finds nothing to do.
 */
async function dropHoldJob(tx: Database, eventId: string, memberId: string) {
  const key = holdJobKey(eventId, memberId);
  await tx.delete(scheduledJob).where(eq(scheduledJob.key, key));
  await tx.delete(outbox).where(eq(outbox.key, `job:${key}`));
}

/** The spot-opened notification for one offer, which carries its buttons. */
function offerKey(eventId: string, memberId: string, offeredAt: Date) {
  return `spot-opened:${eventId}:${memberId}:${offeredAt.getTime()}`;
}

/**
 * The offer's notification once the offer is over: the button used on the
 * event page shows as used, and an offer that ran out loses its buttons.
 */
async function settleOffer(
  tx: Database,
  eventId: string,
  memberId: string,
  offeredAt: Date,
  answer: "accept-spot" | "decline-spot" | null,
) {
  await tx
    .update(notifications)
    .set(answer ? { actionDone: answer } : { actions: [] })
    .where(
      and(
        eq(notifications.key, offerKey(eventId, memberId, offeredAt)),
        isNull(notifications.actionDone),
      ),
    );
}

/** Takes the member off the waiting list, if they're on it. */
export async function removeFromWaitlist(
  tx: Database,
  eventId: string,
  memberId: string,
): Promise<{ offeredAt: Date | null } | null> {
  const [gone] = await tx
    .delete(eventWaitlist)
    .where(
      and(
        eq(eventWaitlist.eventId, eventId),
        eq(eventWaitlist.memberId, memberId),
      ),
    )
    .returning({ offeredAt: eventWaitlist.offeredAt });
  return gone ?? null;
}

/**
 * Takes a member off the waiting list who got onto the sign-up list another
 * way, or who left the chapter: a spot held for them isn't on offer anymore,
 * so its job and its buttons go.
 */
export async function leaveForSignUpList(
  tx: Database,
  eventId: string,
  memberId: string,
) {
  const gone = await removeFromWaitlist(tx, eventId, memberId);
  if (!gone?.offeredAt) return;
  await dropHoldJob(tx, eventId, memberId);
  await settleOffer(tx, eventId, memberId, gone.offeredAt, null);
}

/** Puts the member on the event's sign-up list as a fresh sign-up, with no note. The caller has its chat follow. */
export async function putOnList(
  tx: Database,
  eventId: string,
  memberId: string,
) {
  const values = { note: null, noteForEveryone: false, cancelledAt: null };
  await tx
    .insert(eventSignUps)
    .values({ eventId, memberId, ...values })
    .onConflictDoUpdate({
      target: [eventSignUps.eventId, eventSignUps.memberId],
      set: values,
    });
  await queueMemberCopy(tx, eventId, memberId);
  await scheduleAttendanceNotices(tx, [eventId]);
}

/** Moves the member from the waiting list onto the sign-up list and tells them. */
async function moveIn(
  tx: Database,
  event: EventDetail,
  entry: WaitlistEntry,
  timeZone: string,
) {
  await removeFromWaitlist(tx, event.id, entry.memberId);
  await putOnList(tx, event.id, entry.memberId);
  const day = formatChapterTime(event.starts, timeZone, "EEE, MMM d");
  await sendNotification(tx, {
    // Each place in line is a new join, so moving in again tells them again.
    key: `moved-in:${event.id}:${entry.memberId}:${entry.joinedAt.getTime()}`,
    memberId: entry.memberId,
    category: "events",
    kind: "sign-up-confirmed",
    icon: "circle-check",
    text: [
      { text: "A spot opened at " },
      { text: event.title, bold: true },
      { text: ` on ${day}, so you're signed up.` },
    ],
    href: `/events/${event.id}`,
    email: { subject: `You're in: ${event.title}, ${day}` },
  });
}

/** Offers the member the spot and holds it for them until `holdUntil`. */
async function hold(
  tx: Database,
  event: EventDetail,
  entry: WaitlistEntry,
  at: Date,
  holdUntil: Date,
  waking: WakingHours,
  timeZone: string,
) {
  await tx
    .update(eventWaitlist)
    .set({ offeredAt: at, holdUntil })
    .where(
      and(
        eq(eventWaitlist.eventId, event.id),
        eq(eventWaitlist.memberId, entry.memberId),
      ),
    );
  await dropHoldJob(tx, event.id, entry.memberId);
  await scheduleJob(tx, getQStash(), {
    key: holdJobKey(event.id, entry.memberId),
    kind: HOLD_KIND,
    payload: {
      eventId: event.id,
      memberId: entry.memberId,
      offeredAt: at.toISOString(),
    },
    timing: "deadline",
    due: holdUntil,
  });
  const by = formatChapterTime(holdUntil, timeZone, "h:mm a EEE, MMM d");
  await sendNotification(tx, {
    key: offerKey(event.id, entry.memberId, at),
    memberId: entry.memberId,
    category: "events",
    kind: "spot-opened",
    icon: "clock",
    text: [
      { text: "A spot opened for you at " },
      { text: event.title, bold: true },
      { text: `. Accept it by ${by}, or it goes to the next person.` },
    ],
    href: `/events/${event.id}`,
    actions: ["accept-spot", "decline-spot"],
    email: { subject: `A spot opened for you at ${event.title}` },
    // "Accept it by 5:00 PM" is no use after that: tellSpotGone says so.
    trueUntil: holdUntil,
    // The hold counts only waking hours, so nobody's phone wakes them for it.
    pushFrom: nextWaking(at, waking, timeZone),
  });
}

/** The steps the offer's push has done, if it had one. */
async function pushSteps(
  tx: Database,
  notificationId: string,
): Promise<string[]> {
  const [push] = await tx
    .select({ done: outbox.doneSteps })
    .from(outbox)
    .where(
      // A push timed for the morning is queued under its timed job's key.
      inArray(outbox.key, [
        `push:${notificationId}`,
        `job:push:${notificationId}`,
      ]),
    );
  return push?.done ?? [];
}

/** Whether the offer was emailed after all, or a push got to one of their devices. */
async function offerWentOut(
  tx: Database,
  notificationId: string,
): Promise<boolean> {
  const [emailed] = await tx
    .select({ id: emailSends.id })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.jobKey, `notification-email:${notificationId}`),
        isNotNull(emailSends.sentAt),
      ),
    );
  if (emailed) return true;
  return reachedOne(await pushSteps(tx, notificationId));
}

/**
 * Tells a member their held spot is gone, when the email or push offering it
 * couldn't go before the hold ended. Once for each offer, and not when the
 * other one reached them, they answered it in HQ, are on a list for the event
 * again, can't see the event anymore, or it's too late to come.
 */
export async function tellSpotGone(
  db: Database,
  offer: Offer,
  heldUntil: Date,
): Promise<void> {
  const queued = await db.transaction(async (tx) => {
    await saySpotGone(tx, offer, heldUntil);
    return queuedWorkIn(tx);
  });
  if (queued) await deliverSoon();
}

type Offer = { key: string; memberId: string; href: string | null };

async function saySpotGone(
  tx: Database,
  offer: Offer,
  heldUntil: Date,
): Promise<void> {
  const eventId = eventOfOffer(offer.href);
  if (!eventId) return;
  const { memberId } = offer;
  const [made] = await tx
    .select({ id: notifications.id, answer: notifications.actionDone })
    .from(notifications)
    .where(eq(notifications.key, offer.key));
  const event = await getEvent(tx, eventId);
  if (
    !made ||
    made.answer ||
    !event ||
    event.cancelled ||
    event.closedAt ||
    event.starts <= now() ||
    event.signedUpIds.includes(memberId) ||
    !(await stillSees(tx, event, memberId))
  ) {
    return;
  }
  // The job that ends the hold can run after this one, so their own row may
  // still be there. Only a new place in line, or a new offer, counts.
  const waiting = await loadWaitlist(tx, eventId);
  if (
    waiting.some(
      (w) => w.memberId === memberId && !(w.holdUntil && w.holdUntil <= now()),
    )
  ) {
    return;
  }
  if (await offerWentOut(tx, made.id)) return;
  const settings = await getChapterSettings(tx);
  const app = appName(settings);
  const { timeZone } = settings;
  const until = formatChapterTime(heldUntil, timeZone, "h:mm a EEE, MMM d");
  const canJoin =
    now() < waitlistClosesAt(event) &&
    (await waitlistSwitchedOn(tx)) &&
    (await maySignUp(tx, event, memberId));
  await sendNotification(tx, {
    key: `spot-gone:${offer.key}`,
    memberId,
    category: "events",
    kind: "spot-gone",
    icon: "clock",
    text: [
      { text: `Sorry, ${app} couldn't tell you in time. A spot at ` },
      { text: event.title, bold: true },
      {
        text: ` was held for you until ${until}, and it's gone now.${
          canJoin
            ? " You can join the waiting list again, or sign up if there's room."
            : ""
        }`,
      },
    ],
    href: `/events/${eventId}`,
    email: { subject: `The spot held for you at ${event.title} is gone` },
  });
}

/**
 * Whether the waiting list moves anyone: not while its switch is off for
 * everyone. While it's on for some people, the members waiting joined through
 * it, so they're moved as usual.
 */
function waitlistSwitchedOn(tx: Database): Promise<boolean> {
  return isOnForAnyone(tx, "waiting-list");
}

/** Whether a member waiting for the event can see it now. */
const stillSees = async (tx: Database, event: EventDetail, memberId: string) =>
  canSeeEvent(await loadAccess(tx, memberId), event);

/** Whether a member waiting for the event may sign up for it now. */
const maySignUp = async (tx: Database, event: EventDetail, memberId: string) =>
  mayJoinEvent(await loadAccess(tx, memberId), event);

/**
 * Ends a hold nobody answered: its member is off the waiting list. One who
 * couldn't take the spot, because they can't see the event now, waits on.
 */
async function endHold(
  tx: Database,
  event: EventDetail,
  memberId: string,
  offeredAt: Date,
  heldUntil: Date,
) {
  if (await stillSees(tx, event, memberId)) {
    await removeFromWaitlist(tx, event.id, memberId);
  } else {
    await tx
      .update(eventWaitlist)
      .set({ offeredAt: null, holdUntil: null })
      .where(
        and(
          eq(eventWaitlist.eventId, event.id),
          eq(eventWaitlist.memberId, memberId),
        ),
      );
  }
  await settleOffer(tx, event.id, memberId, offeredAt, null);
  // A push that found no device, or was refused for good, is finished, so it's
  // never late, and only the end of the hold can say the spot is gone.
  const key = offerKey(event.id, memberId, offeredAt);
  const [offer] = await tx
    .select({ id: notifications.id, href: notifications.href })
    .from(notifications)
    .where(eq(notifications.key, key));
  if (offer && missedOne(await pushSteps(tx, offer.id))) {
    await saySpotGone(tx, { key, memberId, href: offer.href }, heldUntil);
  }
}

/**
 * Gives every open spot of the event to the members waiting, first in line
 * first, until the waiting list closes. A member who chose "Ask me first",
 * while the chapter allows it and the list isn't about to close, is offered
 * the spot and holds it; everyone else is moved straight in. Holds that ran
 * out are passed on first. The caller holds the event's row lock
 * (lockEvent), so the spots are counted once for the whole change and never
 * go past the limit.
 *
 * The event's chat then follows its list, so this comes after whoever gave the
 * spot up is off it. Work on several events passes `later` to collect what
 * changed, and follows all their chats at once at its end.
 */
export async function fillSpot(
  tx: Database,
  eventId: string,
  later?: ListChange[],
): Promise<void> {
  const signedUp = await moveUp(tx, eventId);
  if (later) later.push({ eventId, signedUp });
  else await followEventChat(tx, eventId, signedUp);
}

/** `fillSpot` without the chat: who was moved onto the sign-up list. */
async function moveUp(tx: Database, eventId: string): Promise<string[]> {
  if (!(await waitlistSwitchedOn(tx))) return [];
  const at = now();
  const event = await getEvent(tx, eventId);
  if (!event) return [];
  // A hold that ran out passes its spot on, whether or not its job has run.
  const lapsed = await tx
    .select({
      memberId: eventWaitlist.memberId,
      offeredAt: eventWaitlist.offeredAt,
      holdUntil: eventWaitlist.holdUntil,
    })
    .from(eventWaitlist)
    .where(
      and(
        eq(eventWaitlist.eventId, eventId),
        isNotNull(eventWaitlist.holdUntil),
        lte(eventWaitlist.holdUntil, at),
      ),
    );
  for (const l of lapsed) {
    await endHold(tx, event, l.memberId, l.offeredAt!, l.holdUntil!);
  }

  // Nobody who has left the chapter is given a spot, or keeps one held.
  const gone = await tx
    .select({ memberId: eventWaitlist.memberId })
    .from(eventWaitlist)
    .innerJoin(members, eq(members.id, eventWaitlist.memberId))
    .where(
      and(eq(eventWaitlist.eventId, eventId), isNotNull(members.removedAt)),
    );
  for (const { memberId } of gone) {
    await leaveForSignUpList(tx, eventId, memberId);
  }

  if (event.cancelled || event.closedAt) return [];
  const closes = waitlistClosesAt(event);
  if (at >= closes) return [];
  const list = await loadWaitlist(tx, eventId);
  if (list.length === 0) return [];

  const held = list.filter((w) => w.holdUntil).length;
  let room =
    event.attendanceLimit === null
      ? Infinity
      : event.attendanceLimit - event.spotsTaken - held;
  if (room <= 0) return [];

  const [settings, { timeZone }] = await allIn(tx, [
    async () => getWaitlistSettings(tx),
    async () => getChapterSettings(tx),
  ]);
  const asking = settings.askFirst && !closesSoon(event, at);
  const moved: string[] = [];
  for (const entry of list) {
    if (room <= 0) break;
    if (entry.holdUntil) continue;
    // Someone an organiser already put on the list needs no spot.
    if (event.signedUpIds.includes(entry.memberId)) {
      await removeFromWaitlist(tx, eventId, entry.memberId);
      continue;
    }
    // Who can see the event, or sign up for it, may have changed since they
    // joined. They keep their place, in case it changes back.
    if (!(await maySignUp(tx, event, entry.memberId))) continue;
    if (asking && entry.askFirst) {
      // Deadlines run to the slot after, so a hold never ends early, but
      // never past the slot the list closes in, so its job can still pass
      // the spot on.
      const ends = Math.min(
        slotFor(
          "deadline",
          wakingDeadline(at, settings.holdHours, settings.waking, timeZone),
        ).getTime(),
        slotFor("reminder", closes).getTime(),
      );
      await hold(
        tx,
        event,
        entry,
        at,
        new Date(ends),
        settings.waking,
        timeZone,
      );
    } else {
      await moveIn(tx, event, entry, timeZone);
      moved.push(entry.memberId);
    }
    room--;
  }
  return moved;
}

/**
 * The member takes the spot held for them: off the waiting list, onto the
 * sign-up list. False when no spot is held for them now, or they can't see
 * the event anymore. One already held stays theirs when who can sign up is
 * narrowed. The caller holds the event's row lock.
 */
export async function takeHeldSpot(
  tx: Database,
  eventId: string,
  memberId: string,
  from: "event-page" | "notification",
): Promise<boolean> {
  const [entry] = await tx
    .select()
    .from(eventWaitlist)
    .where(
      and(
        eq(eventWaitlist.eventId, eventId),
        eq(eventWaitlist.memberId, memberId),
      ),
    );
  if (!entry?.holdUntil || entry.holdUntil <= now()) return false;
  // A cancelled or closed event, or a waiting list switched off since, has no
  // spot to take.
  const event = await getEvent(tx, eventId);
  if (!event || event.cancelled || event.closedAt) return false;
  if (!(await waitlistSwitchedOn(tx))) return false;
  if (!(await stillSees(tx, event, memberId))) return false;
  await removeFromWaitlist(tx, eventId, memberId);
  await dropHoldJob(tx, eventId, memberId);
  await putOnList(tx, eventId, memberId);
  if (from === "event-page") {
    await settleOffer(tx, eventId, memberId, entry.offeredAt!, "accept-spot");
  }
  await followEventChat(tx, eventId, [memberId]);
  return true;
}

/** Whether the spot a notification offered the member is still theirs to take. */
export async function offerStands(
  db: Database,
  href: string | null,
  memberId: string,
): Promise<boolean> {
  const eventId = eventOfOffer(href);
  if (!eventId) return false;
  const [held] = await db
    .select({ eventId: events.id })
    .from(eventWaitlist)
    .innerJoin(events, eq(events.id, eventWaitlist.eventId))
    .where(
      and(
        eq(eventWaitlist.eventId, eventId),
        eq(eventWaitlist.memberId, memberId),
        gt(eventWaitlist.holdUntil, now()),
        isNull(events.cancelledAt),
      ),
    );
  if (!held) return false;
  const event = await getEvent(db, eventId);
  return event !== null && stillSees(db, event, memberId);
}

/**
 * The member leaves the waiting list, or turns down the spot held for them:
 * a spot they held goes to the next person. Says whether they were on the
 * list and whether a spot was held for them. The caller holds the event's
 * row lock. `later` is `fillSpot`'s.
 */
export async function giveUpPlace(
  tx: Database,
  eventId: string,
  memberId: string,
  from: "event-page" | "notification",
  later?: ListChange[],
): Promise<{ was: "none" | "waiting" | "held" }> {
  const gone = await removeFromWaitlist(tx, eventId, memberId);
  if (!gone) return { was: "none" };
  if (!gone.offeredAt) return { was: "waiting" };
  await dropHoldJob(tx, eventId, memberId);
  if (from === "event-page") {
    await settleOffer(tx, eventId, memberId, gone.offeredAt, "decline-spot");
  }
  await fillSpot(tx, eventId, later);
  return { was: "held" };
}

/** The event a spot notification is about, from its link. */
export function eventOfOffer(href: string | null): string | null {
  return (
    new RegExp(`^/events/(${UUID_SOURCE})$`, "i").exec(href ?? "")?.[1] ?? null
  );
}

/**
 * At the end of a hold: if that offer is still unanswered, it's over and the
 * spot goes to the next person. A hold that was
 * answered, or offered again since, is left as it is.
 */
export const passOnHold: Handler = async ({ payload, db }) => {
  const { eventId, memberId, offeredAt } = z
    .object({
      eventId: z.uuid(),
      memberId: z.uuid(),
      offeredAt: z.iso.datetime(),
    })
    .parse(payload);
  let queued = false;
  await db.transaction(async (tx) => {
    await lockEvent(tx, eventId);
    const [entry] = await tx
      .select({
        offeredAt: eventWaitlist.offeredAt,
        holdUntil: eventWaitlist.holdUntil,
      })
      .from(eventWaitlist)
      .where(
        and(
          eq(eventWaitlist.eventId, eventId),
          eq(eventWaitlist.memberId, memberId),
        ),
      );
    if (entry?.offeredAt?.getTime() !== Date.parse(offeredAt)) return;
    // QStash may call a moment before the slot, so the job ends the hold
    // itself rather than leaving it for the time to pass.
    const event = await getEvent(tx, eventId);
    if (!event) return;
    await endHold(tx, event, memberId, entry.offeredAt, entry.holdUntil!);
    await fillSpot(tx, eventId);
    queued = queuedWorkIn(tx);
  });
  if (queued) await deliverSoon();
};
