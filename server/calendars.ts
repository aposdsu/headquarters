import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, isNull, sql } from "drizzle-orm";
import type { AudienceRow } from "./audience.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  calendarAudiences,
  calendarEditors,
  calendars,
  eventCredits,
  events,
  requirements,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { queueEventCopies } from "./google/member-copies.ts";
import { queueSideEffect } from "./jobs/outbox.ts";
import { canEditCalendar, type Access } from "./permissions/check.ts";

// Chapter calendars: one per requirement, and others people with "Manage
// calendars" make. HQ keeps the master copy; every change reaches the
// calendar's public Google calendar through the outbox, carried out in
// server/google/calendar-sync.ts.

export const CALENDAR_KIND = "google-calendar";
export const CALENDAR_NAME_KIND = "google-calendar-name";
export const CALENDAR_DELETE_KIND = "google-calendar-delete";
export const CALENDAR_SHARING_KIND = "google-calendar-sharing";
export const EVENT_KIND = "google-event";
export const GUEST_KIND = "google-event-attendees";

/** Whether HQ keeps Google's calendars in step. It's chapter-wide. */
export function googleCalendarsOn(db: Database): Promise<boolean> {
  return isOn(db, "google-calendars", null);
}

/**
 * Queues making the calendar in Google. Its key is fixed, so the calendar is
 * made by one outbox row at most; the daily check passes `again` (the day)
 * to make one that's missing from Google. True when this call queued it.
 */
export async function queueCalendarCreate(
  tx: Database,
  calendarId: string,
  again?: string,
): Promise<boolean> {
  return queueSideEffect(tx, {
    key: `${CALENDAR_KIND}:${calendarId}${again ? `:${again}` : ""}`,
    kind: CALENDAR_KIND,
    payload: { calendarId },
  });
}

/**
 * Queues making the Google calendar public or private to match who can see
 * it in HQ: public for everyone in the chapter, private for anything less.
 */
export async function queueCalendarSharing(
  tx: Database,
  calendarId: string,
): Promise<void> {
  await queueSideEffect(tx, {
    key: `${CALENDAR_SHARING_KIND}:${calendarId}:${randomUUID()}`,
    kind: CALENDAR_SHARING_KIND,
    payload: { calendarId },
  });
}

/** Queues giving the Google calendar the calendar's current name. */
export async function queueCalendarRename(
  tx: Database,
  calendarId: string,
): Promise<void> {
  await queueSideEffect(tx, {
    key: `${CALENDAR_NAME_KIND}:${calendarId}:${randomUUID()}`,
    kind: CALENDAR_NAME_KIND,
    payload: { calendarId },
  });
}

/**
 * Queues deleting a calendar from Google, after moving the events listed to
 * wherever they now belong. Called before the calendar's row goes, so its
 * Google id is still known.
 */
export async function queueCalendarDelete(
  tx: Database,
  calendar: { id: string; googleCalendarId: string | null },
  eventIds: string[],
): Promise<void> {
  await queueSideEffect(tx, {
    key: `${CALENDAR_DELETE_KIND}:${calendar.id}`,
    kind: CALENDAR_DELETE_KIND,
    payload: {
      calendarId: calendar.id,
      googleCalendarId: calendar.googleCalendarId,
      eventIds,
    },
  });
}

/**
 * Queues bringing the event's Google copy in line with HQ: making it, moving
 * it to its calendar, changing it, or deleting it once the event is gone
 * from HQ, and every member's own copy with it. Each change gets its own
 * row; the handler reads the event as it is then. Nothing is queued while HQ
 * doesn't keep Google's calendars.
 */
export async function queueEventSync(
  tx: Database,
  eventId: string,
): Promise<void> {
  if (!(await googleCalendarsOn(tx))) return;
  await queueSideEffect(tx, {
    key: `${EVENT_KIND}:${eventId}:${randomUUID()}`,
    kind: EVENT_KIND,
    payload: { eventId },
  });
  // Members' own copies follow it too.
  await queueEventCopies(tx, eventId);
}

/**
 * Queues writing the event to Google with its guests as they are now, and
 * Google emailing them. Guests answer in Google, so a write keeps what Google
 * holds for each guest; only the guest in `answeredGuestId`, whose answer
 * someone just changed in HQ, gets HQ's answer. Nothing is queued while HQ
 * doesn't keep Google's calendars.
 */
export async function queueGuestSync(
  tx: Database,
  eventId: string,
  answeredGuestId?: string,
): Promise<void> {
  if (!(await googleCalendarsOn(tx))) return;
  await queueSideEffect(tx, {
    key: `${GUEST_KIND}:${eventId}:${randomUUID()}`,
    kind: GUEST_KIND,
    payload: answeredGuestId
      ? { eventId, guestId: answeredGuestId }
      : { eventId },
  });
}

/**
 * The calendar an event belongs on in Google: its own pick, or its main
 * requirement's. A suggested event is on none until it's approved.
 */
export async function eventCalendar(
  db: Database,
  eventId: string,
): Promise<typeof calendars.$inferSelect | null> {
  const [event] = await db
    .select({ calendarId: events.calendarId })
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.suggestionState)));
  if (!event) return null;
  if (event.calendarId) {
    const [own] = await db
      .select()
      .from(calendars)
      .where(eq(calendars.id, event.calendarId));
    return own ?? null;
  }
  const [main] = await db
    .select({ calendar: calendars })
    .from(eventCredits)
    .innerJoin(
      calendars,
      eq(calendars.requirementId, eventCredits.requirementId),
    )
    .where(
      and(
        eq(eventCredits.eventId, eventId),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    );
  return main?.calendar ?? null;
}

/** Who can see a calendar: its audience rows, or everyone in the chapter with none. */
export type CalendarAudience = "everyone" | AudienceRow[];

/** Every calendar's audience rows, by calendar. A calendar for everyone has none. */
export async function loadCalendarAudiences(
  db: Database,
): Promise<Map<string, AudienceRow[]>> {
  const found = new Map<string, AudienceRow[]>();
  for (const { calendarId, ...row } of await db
    .select({
      calendarId: calendarAudiences.calendarId,
      accountTypeId: calendarAudiences.accountTypeId,
      groupId: calendarAudiences.groupId,
      positionId: calendarAudiences.positionId,
      memberId: calendarAudiences.memberId,
    })
    .from(calendarAudiences)) {
    found.set(calendarId, [...(found.get(calendarId) ?? []), row]);
  }
  return found;
}

/** Who can see one calendar, from the loaded rows. */
export function whoCanSeeCalendar(
  rows: Map<string, AudienceRow[]>,
  calendarId: string | null,
): CalendarAudience {
  return (calendarId && rows.get(calendarId)) || "everyone";
}

/** The calendar an event is on, in `eventsWithCalendar`: its own pick, or its main requirement's. */
export const calendarOfEvent = sql<
  string | null
>`coalesce(${events.calendarId}, ${calendars.id})`;

/** Each event with the calendar it's on, to narrow with `.where`. */
export function eventsWithCalendar(db: Database) {
  return db
    .select({ eventId: events.id, calendarId: calendarOfEvent })
    .from(events)
    .leftJoin(
      eventCredits,
      and(
        eq(eventCredits.eventId, events.id),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    )
    .leftJoin(
      calendars,
      eq(calendars.requirementId, eventCredits.requirementId),
    )
    .$dynamic();
}

export type CalendarSummary = {
  id: string;
  name: string;
  color: string;
  requirementId: string | null;
  /** Google's id for it, once the outbox has made it there. */
  googleId: string | null;
  /** A Google calendar someone else owns, which HQ only reads. */
  subscribed: boolean;
  audience: CalendarAudience;
  /** Events on it that haven't started yet, cancelled ones left out. */
  upcomingEvents: number;
};

const summary = {
  id: calendars.id,
  name: calendars.name,
  color: calendars.color,
  requirementId: calendars.requirementId,
  googleId: calendars.googleCalendarId,
  subscribed: sql<boolean>`${calendars.subscribedGoogleId} is not null`,
};

/**
 * Every chapter calendar, requirements' first, then the others, by name,
 * with who can see each and how many events it has coming up.
 */
export async function listCalendars(db: Database): Promise<CalendarSummary[]> {
  // One after another: inside a transaction they share one connection.
  const rows = await db
    .select(summary)
    .from(calendars)
    // Subscribed calendars are listed apart (server/subscribed-calendars.ts).
    .where(isNull(calendars.subscribedGoogleId))
    .orderBy(asc(calendars.name));
  const audiences = await loadCalendarAudiences(db);
  const upcoming = await eventsWithCalendar(db).where(
    and(
      gte(events.startsAt, now()),
      isNull(events.cancelledAt),
      isNull(events.suggestionState),
    ),
  );
  const listed = rows.map((c) => ({
    ...c,
    audience: whoCanSeeCalendar(audiences, c.id),
    upcomingEvents: upcoming.filter((e) => e.calendarId === c.id).length,
  }));
  return [
    ...listed.filter((c) => c.requirementId),
    ...listed.filter((c) => !c.requirementId),
  ];
}

/** One calendar, or null. */
export async function getCalendar(
  db: Database,
  id: string,
): Promise<
  | (Omit<CalendarSummary, "upcomingEvents"> & {
      subscribedGoogleId: string | null;
    })
  | null
> {
  const [found] = await db
    .select({ ...summary, subscribedGoogleId: calendars.subscribedGoogleId })
    .from(calendars)
    .where(eq(calendars.id, id));
  if (!found) return null;
  return {
    ...found,
    audience: whoCanSeeCalendar(await loadCalendarAudiences(db), id),
  };
}

/**
 * The calendars a member can put events on, for the event form's Calendar
 * select, by name. A subscribed calendar's events come from Google, so it's
 * never one.
 */
export async function calendarsToEdit(
  db: Database,
  access: Access,
): Promise<
  { id: string; name: string; color: string; requirementId: string | null }[]
> {
  const rows = await db
    .select({
      id: calendars.id,
      name: calendars.name,
      color: calendars.color,
      requirementId: calendars.requirementId,
    })
    .from(calendars)
    .where(isNull(calendars.subscribedGoogleId))
    .orderBy(asc(calendars.name));
  return rows.filter((c) => canEditCalendar(access, c.id));
}

/** The colors of the calendars that aren't a requirement's. */
export async function otherCalendarColors(db: Database): Promise<string[]> {
  return (
    await db
      .select({ color: calendars.color })
      .from(calendars)
      .where(isNull(calendars.requirementId))
  ).map((c) => c.color);
}

/**
 * Gives the requirement's calendar the requirement's current name and color,
 * making it the first time, with `madeBy` as its first editor, and sends
 * what Google needs to know: a new calendar, or its new name. The color
 * stays in HQ.
 */
export async function saveRequirementCalendar(
  tx: Database,
  requirementId: string,
  madeBy?: string,
): Promise<void> {
  const [requirement] = await tx
    .select({ name: requirements.name, color: requirements.color })
    .from(requirements)
    .where(eq(requirements.id, requirementId));
  if (!requirement) return;
  const [was] = await tx
    .select({ id: calendars.id, name: calendars.name })
    .from(calendars)
    .where(eq(calendars.requirementId, requirementId));
  const [saved] = await tx
    .insert(calendars)
    .values({ requirementId, ...requirement })
    .onConflictDoUpdate({ target: calendars.requirementId, set: requirement })
    .returning({ id: calendars.id });
  if (!was && madeBy) {
    await tx
      .insert(calendarEditors)
      .values({ calendarId: saved!.id, memberId: madeBy });
  }
  if (!(await googleCalendarsOn(tx))) return;
  if (!was) await queueCalendarCreate(tx, saved!.id);
  else if (was.name !== requirement.name) await queueCalendarRename(tx, was.id);
}

/**
 * Whether deleting a calendar in HQ should delete it from Google: while HQ
 * keeps Google in step, and also once it's off for a calendar already made
 * there, so no public calendar is left in Google that HQ has no record of.
 */
export async function googleDeleteNeeded(
  tx: Database,
  calendar: { googleCalendarId: string | null },
): Promise<boolean> {
  return calendar.googleCalendarId !== null || (await googleCalendarsOn(tx));
}

/**
 * The events on a calendar being deleted that Google's copies should follow
 * to their new calendar. None while HQ isn't keeping Google in step: the
 * daily check writes them once it is again.
 */
export async function eventsToMove(
  tx: Database,
  calendarId: string,
): Promise<string[]> {
  if (!(await googleCalendarsOn(tx))) return [];
  const on = await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.calendarId, calendarId));
  return on.map((e) => e.id);
}

/**
 * Queues deleting the requirement's calendar from Google, before the
 * requirement and its calendar are deleted in HQ. Events other requirements
 * put on it move back to their own main requirement's calendar first.
 */
export async function queueRequirementCalendarDelete(
  tx: Database,
  requirementId: string,
): Promise<void> {
  const [calendar] = await tx
    .select({ id: calendars.id, googleCalendarId: calendars.googleCalendarId })
    .from(calendars)
    .where(eq(calendars.requirementId, requirementId));
  if (!calendar || !(await googleDeleteNeeded(tx, calendar))) return;
  await queueCalendarDelete(tx, calendar, await eventsToMove(tx, calendar.id));
}
