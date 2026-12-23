import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { AudienceRow } from "./audience.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  calendarAudiences,
  calendarEditors,
  calendars,
  chapterSettings,
  eventCredits,
  events,
  requirements,
  type EventAudience,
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
export const PRIVATE_CALENDAR_KIND = "google-private-calendar";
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
  await noteOpening(tx, calendarId);
  return queueSideEffect(tx, {
    key: `${CALENDAR_KIND}:${calendarId}${again ? `:${again}` : ""}`,
    kind: CALENDAR_KIND,
    payload: { calendarId },
  });
}

/** A calendar that isn't waiting to be public in Google. */
export const NOT_OPENING = { openingSince: null, openingHeldBy: null };

/**
 * Notes since when a calendar for everyone has waited to be public in Google,
 * keeping the first time while it's still waiting, and clears it for any other.
 */
export async function noteOpening(
  tx: Database,
  calendarId: string,
): Promise<void> {
  const waits = await isForEveryone(tx, calendarId);
  await tx
    .update(calendars)
    .set(
      waits
        ? {
            openingSince: sql`coalesce(${calendars.openingSince}, ${now()})`,
            // What stopped an earlier wait says nothing of a new one.
            openingHeldBy: sql`case when ${calendars.openingSince} is null then null else ${calendars.openingHeldBy} end`,
          }
        : NOT_OPENING,
    )
    .where(eq(calendars.id, calendarId));
}

/** How long a calendar has waited to open: minutes are usual, days need someone to look into it. */
export type Opening = "soon" | "late" | "stuck";

const LATE_MS = 10 * 60 * 1000;
// The third day.
const STUCK_MS = 2 * 24 * 60 * 60 * 1000;

/** Null for a calendar that's public in Google, or isn't for everyone. */
export function openingOf(calendar: {
  audience: CalendarAudience;
  openingSince: Date | null;
}): Opening | null {
  if (calendar.audience !== "everyone" || !calendar.openingSince) return null;
  const waited = now().getTime() - calendar.openingSince.getTime();
  return waited >= STUCK_MS ? "stuck" : waited >= LATE_MS ? "late" : "soon";
}

/** What keeps a calendar from opening, when that's known. */
export const openingStoppedBy = (calendar: {
  googleId: string | null;
  openingHeldBy: "events" | "google" | null;
}) => (calendar.googleId ? calendar.openingHeldBy : "not-made");

/**
 * Queues making the Google calendar public or private to match who can see
 * it in HQ: public for everyone in the chapter, private for anything less.
 */
export async function queueCalendarSharing(
  tx: Database,
  calendarId: string,
): Promise<void> {
  await noteOpening(tx, calendarId);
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
  calendar: Pick<
    typeof calendars.$inferSelect,
    "id" | "name" | "googleCalendarId" | "googleMadeBy"
  >,
  eventIds: string[],
): Promise<void> {
  await queueSideEffect(tx, {
    key: `${CALENDAR_DELETE_KIND}:${calendar.id}`,
    kind: CALENDAR_DELETE_KIND,
    payload: {
      calendarId: calendar.id,
      // Its row is gone by the time this runs.
      name: calendar.name,
      googleCalendarId: calendar.googleCalendarId,
      googleMadeBy: calendar.googleMadeBy,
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

/** Whether everyone in the chapter can see the calendar, which makes it public in Google. False once it's deleted. */
export async function isForEveryone(
  db: Database,
  calendarId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ limitedBy: calendarAudiences.id })
    .from(calendars)
    .leftJoin(calendarAudiences, eq(calendarAudiences.calendarId, calendars.id))
    .where(eq(calendars.id, calendarId))
    .limit(1);
  return row !== undefined && row.limitedBy === null;
}

/** What decides where an event may be in Google. */
type Audienced = {
  keepOffPublic: boolean;
  whoCanSee: EventAudience | "everyone" | null;
};

/**
 * May this event be on this Google calendar? One that has been on a calendar
 * only some people can see goes only on private ones. The event's own "Who can
 * see it" applies in HQ, so it isn't asked here.
 */
export function mayBeOnGoogle(
  event: Audienced,
  calendarIsPublic: boolean,
): boolean {
  if (!calendarIsPublic) return true;
  return !event.keepOffPublic;
}

// The chapter_settings row holding Google's id for HQ's own private calendar.
export const PRIVATE_CALENDAR_ROW = "privateGoogleCalendar";
/** The address of the account that made it, as `calendars.googleMadeBy`. */
export const PRIVATE_CALENDAR_BY_ROW = "privateGoogleCalendarMadeBy";

/** Google's id for the private calendar HQ keeps for events that can't go on their own, once it's made. */
export async function privateCalendarId(db: Database): Promise<string | null> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, PRIVATE_CALENDAR_ROW));
  return row?.value ?? null;
}

/** Queues making HQ's private calendar, as `queueCalendarCreate` does a chapter calendar. */
export async function queuePrivateCalendarCreate(
  tx: Database,
  again?: string,
): Promise<boolean> {
  return queueSideEffect(tx, {
    key: `${PRIVATE_CALENDAR_KIND}${again ? `:${again}` : ""}`,
    kind: PRIVATE_CALENDAR_KIND,
    payload: {},
  });
}

/** Where an event's copy goes in Google. */
export type GooglePlace = {
  /** The chapter's calendar; null for HQ's own private one. */
  calendarId: string | null;
  /** Anyone can read what's on it. */
  isPublic: boolean;
  /** Null until the calendar is made there. */
  googleCalendarId: string | null;
  /** Queues making it; true when this call queued it. */
  queueCreate: () => Promise<boolean>;
};

/**
 * The Google calendar an event goes on: its own calendar's, or HQ's private
 * one when it can't be there. Guests keep their invitation either way. Null
 * for an event on no calendar.
 */
export async function placeInGoogle(
  db: Database,
  event: Audienced & { id: string },
): Promise<GooglePlace | null> {
  const calendar = await eventCalendar(db, event.id);
  if (!calendar) return null;
  const isPublic = await isForEveryone(db, calendar.id);
  if (mayBeOnGoogle(event, isPublic)) {
    return {
      calendarId: calendar.id,
      isPublic,
      googleCalendarId: calendar.googleCalendarId,
      queueCreate: () => queueCalendarCreate(db, calendar.id),
    };
  }
  return {
    calendarId: null,
    isPublic: false,
    googleCalendarId: await privateCalendarId(db),
    queueCreate: () => queuePrivateCalendarCreate(db),
  };
}

/** Which of these events are on a calendar only some people can see, with that calendar. */
async function onLimitedCalendars(
  tx: Database,
  eventIds: string[],
): Promise<Map<string, string>> {
  if (!eventIds.length) return new Map();
  const on = await eventsWithCalendar(tx).where(inArray(events.id, eventIds));
  const audiences = await loadCalendarAudiences(tx);
  return new Map(
    on.flatMap(({ eventId, calendarId }) =>
      calendarId && whoCanSeeCalendar(audiences, calendarId) !== "everyone"
        ? [[eventId, calendarId] as const]
        : [],
    ),
  );
}

/**
 * Call before a change that can move events to another calendar, and call what
 * it answers once they've moved: each that left a calendar only some people
 * can see is kept off public Google calendars from then on.
 */
export async function watchCalendars(
  tx: Database,
  eventIds: string[],
): Promise<() => Promise<void>> {
  const before = await onLimitedCalendars(tx, eventIds);
  return async () => {
    if (!before.size) return;
    const after = await eventsWithCalendar(tx).where(
      inArray(events.id, [...before.keys()]),
    );
    const left = after
      .filter((e) => e.calendarId !== before.get(e.eventId))
      .map((e) => e.eventId);
    if (!left.length) return;
    await tx
      .update(events)
      .set({ keepOffPublic: true })
      .where(inArray(events.id, left));
  };
}

/**
 * Lets events kept off public Google calendars on them again, once someone has
 * opened them to everyone in the chapter: those of these that everyone can
 * see now, on a calendar for everyone. Answers which ones.
 */
export async function allowOnPublic(
  tx: Database,
  eventIds: string[],
): Promise<string[]> {
  const limited = await onLimitedCalendars(tx, eventIds);
  const open = eventIds.filter((id) => !limited.has(id));
  if (!open.length) return [];
  const allowed = await tx
    .update(events)
    .set({ keepOffPublic: false })
    .where(
      and(
        inArray(events.id, open),
        eq(events.keepOffPublic, true),
        isNull(events.whoCanSee),
        isNull(events.suggestionState),
      ),
    )
    .returning({ id: events.id });
  return allowed.map((e) => e.id);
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

/** The events on a calendar, past ones included, without cancelled ones and suggestions. */
export async function eventIdsOn(
  db: Database,
  calendarId: string,
): Promise<string[]> {
  const found = await eventsWithCalendar(db).where(
    and(
      eq(calendarOfEvent, calendarId),
      isNull(events.cancelledAt),
      isNull(events.suggestionState),
    ),
  );
  return found.map((e) => e.eventId);
}

/**
 * How these events would show on a calendar that's public in Google: how many
 * people outside the chapter could see though only some people can in HQ, and
 * how many would stay hidden from them.
 */
export async function countIfPublic(
  db: Database,
  eventIds: string[],
): Promise<{ onlySomeInHq: number; stayHidden: number }> {
  const on = await db
    .select({
      keepOffPublic: events.keepOffPublic,
      whoCanSee: events.whoCanSee,
    })
    .from(events)
    .where(inArray(events.id, eventIds));
  const shown = on.filter((event) => mayBeOnGoogle(event, true));
  return {
    onlySomeInHq: shown.filter((event) => event.whoCanSee !== null).length,
    stayHidden: on.filter(
      (event) => event.keepOffPublic && !mayBeOnGoogle(event, true),
    ).length,
  };
}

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
  /** Since when it has waited to be public in Google; null when it isn't waiting. */
  openingSince: Date | null;
  /** What stopped the last try to make it public. */
  openingHeldBy: "events" | "google" | null;
  /** Events on it that haven't started yet, cancelled ones left out. */
  upcomingEvents: number;
};

const summary = {
  id: calendars.id,
  name: calendars.name,
  color: calendars.color,
  requirementId: calendars.requirementId,
  googleId: calendars.googleCalendarId,
  openingSince: calendars.openingSince,
  openingHeldBy: calendars.openingHeldBy,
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
    .select()
    .from(calendars)
    .where(eq(calendars.requirementId, requirementId));
  if (!calendar || !(await googleDeleteNeeded(tx, calendar))) return;
  await queueCalendarDelete(tx, calendar, await eventsToMove(tx, calendar.id));
}
