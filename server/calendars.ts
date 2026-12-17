import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { calendars, eventCredits, events, requirements } from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { queueEventCopies } from "./google/member-copies.ts";
import { queueSideEffect } from "./jobs/outbox.ts";

// Chapter calendars: one per requirement, and others people with "Manage
// calendars" make. HQ keeps the master copy; every change reaches the
// calendar's public Google calendar through the outbox, carried out in
// server/google/calendar-sync.ts.

export const CALENDAR_KIND = "google-calendar";
export const CALENDAR_NAME_KIND = "google-calendar-name";
export const CALENDAR_DELETE_KIND = "google-calendar-delete";
export const EVENT_KIND = "google-event";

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

/** The calendar an event belongs on: its own pick, or its main requirement's. */
export async function eventCalendar(
  db: Database,
  eventId: string,
): Promise<typeof calendars.$inferSelect | null> {
  const [event] = await db
    .select({ calendarId: events.calendarId })
    .from(events)
    .where(eq(events.id, eventId));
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

export type CalendarSummary = {
  id: string;
  name: string;
  color: string;
  requirementId: string | null;
  /** Google's id for it, once the outbox has made it there. */
  googleId: string | null;
};

const summary = {
  id: calendars.id,
  name: calendars.name,
  color: calendars.color,
  requirementId: calendars.requirementId,
  googleId: calendars.googleCalendarId,
};

/** Every chapter calendar, requirements' first, then the others, by name. */
export async function listCalendars(db: Database): Promise<CalendarSummary[]> {
  const rows = await db
    .select(summary)
    .from(calendars)
    .orderBy(asc(calendars.name));
  return [
    ...rows.filter((c) => c.requirementId),
    ...rows.filter((c) => !c.requirementId),
  ];
}

/** One calendar, or null. */
export async function getCalendar(
  db: Database,
  id: string,
): Promise<CalendarSummary | null> {
  const [found] = await db
    .select(summary)
    .from(calendars)
    .where(eq(calendars.id, id));
  return found ?? null;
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
 * making it the first time, and sends what Google needs to know: a new
 * calendar, or its new name. The color stays in HQ.
 */
export async function saveRequirementCalendar(
  tx: Database,
  requirementId: string,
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
