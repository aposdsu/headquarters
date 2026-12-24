import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { durationInWords } from "../../lib/duration.ts";
import { linkKind } from "../../lib/locations.ts";
import type {
  SharedEvent,
  UpcomingEvent,
} from "../../lib/messages/shared-event.ts";
import { loadCalendarAudiences } from "../calendars.ts";
import {
  audienceOf,
  eventsBetween,
  eventsById,
  firstClash,
  type EventRow,
} from "../calendar-view.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  eventChairs,
  eventCredits,
  eventSignUps,
  members,
  requirements,
} from "../db/schema.ts";
import {
  firstStanding,
  memberStanding,
  type FirstStanding,
} from "../event-standing.ts";
import { canSeeEvent } from "../events.ts";
import { isOn } from "../features/check.ts";
import {
  loadOwnEvents,
  type MemberGoogleDeps,
} from "../google/member-calendar.ts";
import { eventChatsFor } from "./event-chats.ts";
import { loadTermAccess, type Access } from "../permissions/check.ts";
import { termIncludingToday } from "../terms.ts";

// Events shared in a chat. The message holds only which event, so what a member
// sees of it is always what's true now, and only what they may see.

const DAY = 24 * 60 * 60 * 1000;

/** The ones of these this member may see. A suggested event is nobody's to share. */
const seenBy = (access: Access, rows: EventRow[]) =>
  rows.filter((e) => !e.suggestionState && canSeeEvent(access, audienceOf(e)));

/** When and where, for the overlap with the member's own calendar. */
export type EventTimes = { id: string; starts: Date; ends: Date };

/**
 * These events as the member sees them, all read at once. One they may not see,
 * one that's deleted or only suggested, and one that never was are all left out
 * the same way. `toCompare` are the ones whose overlaps are worth looking for.
 */
export async function sharedEvents(
  db: Database,
  access: Access,
  ids: readonly string[],
): Promise<{ events: SharedEvent[]; toCompare: EventTimes[] }> {
  if (ids.length === 0 || !(await isOn(db, "events", access)))
    return { events: [], toCompare: [] };
  const audiences = await loadCalendarAudiences(db);
  const rows = seenBy(
    access,
    await eventsById(db, access.memberId, audiences, [...ids]),
  );
  if (rows.length === 0) return { events: [], toCompare: [] };
  const { timeZone } = await getChapterSettings(db);
  const waitlists = await isOn(db, "waiting-list", access);
  const counts = await countsFor(
    db,
    rows.map((e) => e.id),
  );
  const chats = await eventChatsFor(
    db,
    access,
    rows.map((e) => e.id),
  );
  const at = now();
  const events = rows.map((e): SharedEvent => {
    const standing = firstStanding(
      memberStanding(
        access,
        {
          ...audienceOf(e),
          starts: e.startsAt,
          ends: e.endsAt,
          signUpsOpenAt: e.signUpsOpenAt,
          signUpsLockAt: e.signUpsLockAt,
          closedAt: e.closedAt,
          cancelled: e.cancelledAt !== null,
          attendanceLimit: e.attendanceLimit,
          spotsTaken: e.spotsTaken,
          heldSpots: e.heldSpots,
        },
        waitlists ? e.waitlist : null,
        at,
      ),
    );
    return {
      ...listed(e, timeZone),
      spots: { taken: e.spotsTaken, limit: e.attendanceLimit },
      counts: counts.get(e.id) ?? null,
      standing: inWords(standing, timeZone),
      chat: chats.get(e.id),
    };
  });
  const still = new Set(
    events.flatMap((e) =>
      ["cancelled", "over", "signed-up"].includes(e.standing.is) ? [] : e.id,
    ),
  );
  return {
    events,
    toCompare: rows
      .filter((e) => still.has(e.id))
      .map((e) => ({ id: e.id, starts: e.startsAt, ends: e.endsAt })),
  };
}

/**
 * What each of these overlaps in the member's own Google Calendar, by the event's
 * id. Google is asked once, whatever the number, and an event is left out when
 * it overlaps nothing or Google doesn't answer.
 */
export async function overlapsOf(
  db: Database,
  access: Access,
  events: readonly EventTimes[],
  deps: MemberGoogleDeps = {},
): Promise<Record<string, string>> {
  if (events.length === 0) return {};
  if (!(await isOn(db, "calendar-reading", access))) return {};
  const own = await loadOwnEvents(
    db,
    access.memberId,
    {
      from: new Date(Math.min(...events.map((e) => e.starts.getTime()))),
      to: new Date(Math.max(...events.map((e) => e.ends.getTime()))),
    },
    deps,
  );
  if (own.status !== "ok") return {};
  return Object.fromEntries(
    events.flatMap((event) => {
      const clash = firstClash(own.events, event, access.memberId);
      return clash ? [[event.id, clash.title]] : [];
    }),
  );
}

/** The events still to start that the member may see, soonest first. */
export async function eventsToShare(
  db: Database,
  access: Access,
): Promise<UpcomingEvent[]> {
  if (!(await isOn(db, "events", access))) return [];
  const at = now();
  const audiences = await loadCalendarAudiences(db);
  const { timeZone } = await getChapterSettings(db);
  return seenBy(
    access,
    await eventsBetween(db, access.memberId, audiences, { from: at, to: null }),
  )
    .filter((e) => e.startsAt > at && !e.cancelledAt)
    .sort(
      (a, b) =>
        a.startsAt.getTime() - b.startsAt.getTime() ||
        a.title.localeCompare(b.title),
    )
    .map((e) => listed(e, timeZone));
}

/**
 * Whether everyone among these people may see the event, for telling whoever
 * shares it. People who've left the chapter don't count. When the one asking
 * can't see it themselves, the answer is the same as for one everybody sees.
 */
export async function everyoneSees(
  db: Database,
  access: Access,
  eventId: string,
  memberIds: readonly string[],
): Promise<boolean> {
  if (memberIds.length === 0 || !(await isOn(db, "events", access)))
    return true;
  const audiences = await loadCalendarAudiences(db);
  const [event] = seenBy(
    access,
    await eventsById(db, access.memberId, audiences, [eventId]),
  );
  if (!event) return true;
  const audience = { ...audienceOf(event), ...(await whoIsIn(db, eventId)) };
  if (
    audience.whoCanSee === "everyone" &&
    audience.calendarWhoCanSee === "everyone"
  )
    return true;
  const here = await db
    .select({ id: members.id })
    .from(members)
    .where(and(inArray(members.id, [...memberIds]), isNull(members.removedAt)));
  const term = await termIncludingToday(db);
  const accessOf = await loadTermAccess(
    db,
    term ? [term.id] : [],
    here.map((m) => m.id),
  );
  return here.every((m) =>
    canSeeEvent(accessOf(term?.id ?? "", m.id), audience),
  );
}

function inWords(
  standing: FirstStanding,
  timeZone: string,
): SharedEvent["standing"] {
  const opens = (at: Date) =>
    formatChapterTime(at, timeZone, "EEE, MMM d 'at' h:mm a");
  if (standing.is === "not-open")
    return { is: "not-open", opens: opens(standing.opensAt) };
  if (standing.is === "waiting") {
    const { opensAt, ...rest } = standing;
    return { ...rest, opens: opensAt && opens(opensAt) };
  }
  return standing;
}

const listed = (e: EventRow, timeZone: string): UpcomingEvent => ({
  id: e.id,
  title: e.title,
  when: whenWords(e, timeZone),
  place: placeWords(e),
});

/** "Thu, Mar 18 · 2:00–5:00 PM", or "Sat, Mar 27, 9:00 AM to Sun, Mar 28, 5:00 PM". */
function whenWords(e: EventRow, timeZone: string): string {
  const time = (d: Date, pattern: string) =>
    formatChapterTime(d, timeZone, pattern);
  // An all-day event ends as the day after its last begins.
  const last = new Date(e.endsAt.getTime() - (e.allDay ? DAY : 0));
  const [from, to] = [e.startsAt, last].map((d) => time(d, "EEE, MMM d"));
  const oneDay = time(e.startsAt, "yyyy-MM-dd") === time(last, "yyyy-MM-dd");
  if (e.allDay) return oneDay ? `${from} · All day` : `${from} to ${to}`;
  if (!oneDay) {
    return `${from}, ${time(e.startsAt, "h:mm a")} to ${to}, ${time(e.endsAt, "h:mm a")}`;
  }
  const shared = time(e.startsAt, "a") === time(e.endsAt, "a");
  return `${from} · ${time(e.startsAt, shared ? "h:mm" : "h:mm a")}–${time(e.endsAt, "h:mm a")}`;
}

function placeWords({
  place,
  places,
}: Pick<EventRow, "place" | "places">): string | null {
  if (place === null) return null;
  // A call's address is long and says little, so its kind stands for it.
  const name = linkKind(place) ?? place;
  return places > 1 ? `${name} +${places - 1} more` : name;
}

/** Everyone who chairs or signed up for an event: they see it whatever its calendar. */
async function whoIsIn(db: Database, eventId: string) {
  const chairs = await db
    .select({ id: eventChairs.memberId })
    .from(eventChairs)
    .where(eq(eventChairs.eventId, eventId));
  const signedUp = await db
    .select({ id: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(eq(eventSignUps.eventId, eventId), isNull(eventSignUps.cancelledAt)),
    );
  return {
    chairIds: chairs.map((c) => c.id),
    signedUpIds: signedUp.map((s) => s.id),
  };
}

/** What coming to each event counts for: "Service · 3 hours". */
async function countsFor(
  db: Database,
  eventIds: string[],
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      eventId: eventCredits.eventId,
      amount: eventCredits.amount,
      name: requirements.name,
      kind: requirements.kind,
    })
    .from(eventCredits)
    .innerJoin(requirements, eq(requirements.id, eventCredits.requirementId))
    .where(
      and(
        inArray(eventCredits.eventId, eventIds),
        eq(eventCredits.kind, "attending"),
      ),
    )
    .orderBy(asc(eventCredits.position));
  return new Map(
    [...Map.groupBy(rows, (r) => r.eventId)].map(([id, credits]) => [
      id,
      credits
        .map(
          (c) =>
            `${c.name} · ${c.kind === "hours" ? durationInWords(c.amount) : c.amount}`,
        )
        .join(", "),
    ]),
  );
}
