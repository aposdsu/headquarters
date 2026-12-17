import { and, count, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  calendars,
  eventAttendance,
  eventChairs,
  eventCheckIns,
  eventCredits,
  events,
  eventSignUps,
  hiddenChapterCalendars,
} from "./db/schema.ts";
import { canSeeEvent, mayJoinEvent, signUpWindow } from "./events.ts";
import { isOn } from "./features/check.ts";
import {
  loadOwnEvents,
  type GoogleCalendar,
  type GoogleEvent,
  type MemberGoogleDeps,
} from "./google/member-calendar.ts";
import { appUrl } from "./jobs/qstash.ts";
import { loadAccess, type Access } from "./permissions/check.ts";

// What the Events page's calendar shows a member: the chapter events they can
// see, from the calendars they haven't hidden, with their own Google events
// beside them, read from Google as they look. A Google event that is a copy
// of a chapter event shows once, as the chapter event.

export type Show = "all" | "signed-up" | "fits";

export type ChapterEntry = {
  kind: "chapter";
  eventId: string;
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
  calendarId: string | null;
  /** One of the eight calendar colors. */
  color: string;
  signedUp: boolean;
  cancelled: boolean;
  /** For a past event they signed up for: whether they checked in or sent attendance. */
  attendance: "attended" | "did-not-attend" | null;
  /** A copy of it is in their Google Calendar. */
  inGoogleCalendar: boolean;
  /** It overlaps a busy Google event that isn't its own copy. */
  clash: boolean;
  /** For the popover and list rows. */
  place: string | null;
  calendarName: string | null;
  spotsTaken: number;
  attendanceLimit: number | null;
  /** What the member can do from the popover, as on the event page. */
  action: "sign-up" | "cancel" | null;
  window: "open" | "not-open" | "locked";
};

export type GoogleEntry = {
  kind: "google";
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
  calendarName: string;
};

export type Entry = ChapterEntry | GoogleEntry;

export type CalendarView = {
  entries: Entry[];
  /** The summary boxes: every upcoming sign-up, and every event that fits. */
  lists: { signedUp: ChapterEntry[]; fits: ChapterEntry[] | null };
  calendars: {
    id: string;
    name: string;
    color: string;
    hidden: boolean;
    /** A requirement's own calendar. */
    isRequirement: boolean;
  }[];
  google: "ok" | "not-connected" | "failed" | "access-ended";
  /** The member's own Google calendars, shown or hidden in HQ, while connected. */
  googleCalendars: GoogleCalendar[];
  counts: { signedUp: number; fits: number | null };
};

type EventRow = typeof events.$inferSelect & {
  calendarId: string | null;
  color: string;
  calendarName: string | null;
  spotsTaken: number;
  chairIds: string[];
};

/** The events overlapping [from, to), with the calendar each is on and its chairs. */
async function eventsBetween(db: Database, from: Date, to: Date | null) {
  const rows = await db
    .select()
    .from(events)
    .where(
      and(gt(events.endsAt, from), to ? lt(events.startsAt, to) : undefined),
    );
  if (rows.length === 0) return [];
  const ids = rows.map((e) => e.id);
  // One after another: inside a transaction they share one connection.
  const mains = await db
    .select({
      eventId: eventCredits.eventId,
      calendarId: calendars.id,
    })
    .from(eventCredits)
    .innerJoin(
      calendars,
      eq(calendars.requirementId, eventCredits.requirementId),
    )
    .where(
      and(
        inArray(eventCredits.eventId, ids),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    );
  const known = new Map(
    (
      await db
        .select({
          id: calendars.id,
          color: calendars.color,
          name: calendars.name,
        })
        .from(calendars)
    ).map((c) => [c.id, c]),
  );
  const taken = new Map(
    (
      await db
        .select({ eventId: eventSignUps.eventId, n: count() })
        .from(eventSignUps)
        .where(
          and(
            inArray(eventSignUps.eventId, ids),
            isNull(eventSignUps.cancelledAt),
          ),
        )
        .groupBy(eventSignUps.eventId)
    ).map((r) => [r.eventId, r.n]),
  );
  const chairs = await db
    .select({ eventId: eventChairs.eventId, memberId: eventChairs.memberId })
    .from(eventChairs)
    .where(inArray(eventChairs.eventId, ids));
  const mainOf = new Map(mains.map((m) => [m.eventId, m.calendarId]));
  return rows.map((e): EventRow => {
    const calendarId = e.calendarId ?? mainOf.get(e.id) ?? null;
    return {
      ...e,
      calendarId,
      color: (calendarId && known.get(calendarId)?.color) || "gray",
      calendarName: (calendarId && known.get(calendarId)?.name) || null,
      spotsTaken: taken.get(e.id) ?? 0,
      chairIds: chairs.filter((c) => c.eventId === e.id).map((c) => c.memberId),
    };
  });
}

const audienceOf = (e: EventRow) => ({
  whoCanSee: e.whoCanSee ?? ("everyone" as const),
  whoCanSignUp: e.whoCanSignUp ?? ("everyone-who-can-see" as const),
  organiserId: e.organiserMemberId,
  chairIds: e.chairIds,
});

/** A Google event that is a copy of the chapter event: by its iCalendar UID or HQ's link in it. */
function isCopyOf(google: GoogleEvent, eventId: string): boolean {
  return (
    google.iCalUID === `${eventId.replaceAll("-", "")}@google.com` ||
    (google.description ?? "").includes(appUrl(`/events/${eventId}`))
  );
}

const overlaps = (
  a: { starts: Date; ends: Date },
  b: { start: Date; end: Date },
) => a.starts < b.end && b.start < a.ends;

/** The member's sign-ups (not cancelled), and which events they attended. */
async function theirs(db: Database, memberId: string, eventIds: string[]) {
  if (eventIds.length === 0) {
    return { signedUp: new Set<string>(), attended: new Set<string>() };
  }
  const signUps = await db
    .select({ eventId: eventSignUps.eventId })
    .from(eventSignUps)
    .where(
      and(
        eq(eventSignUps.memberId, memberId),
        isNull(eventSignUps.cancelledAt),
        inArray(eventSignUps.eventId, eventIds),
      ),
    );
  const checkedIn = await db
    .select({ eventId: eventCheckIns.eventId })
    .from(eventCheckIns)
    .where(
      and(
        eq(eventCheckIns.memberId, memberId),
        inArray(eventCheckIns.eventId, eventIds),
      ),
    );
  const sent = await db
    .select({ eventId: eventAttendance.eventId })
    .from(eventAttendance)
    .where(
      and(
        eq(eventAttendance.memberId, memberId),
        inArray(eventAttendance.eventId, eventIds),
      ),
    );
  return {
    signedUp: new Set(signUps.map((s) => s.eventId)),
    attended: new Set([...checkedIn, ...sent].map((a) => a.eventId)),
  };
}

/**
 * Upcoming open events the member may sign up for, aren't signed up for, and
 * that don't clash with their busy Google events.
 */
function fitting(
  rows: EventRow[],
  access: Access,
  signedUp: Set<string>,
  busy: GoogleEvent[],
  at: Date,
) {
  return rows.filter(
    (e) =>
      e.startsAt > at &&
      !signedUp.has(e.id) &&
      signUpWindow(
        {
          signUpsOpenAt: e.signUpsOpenAt,
          signUpsLockAt: e.signUpsLockAt,
          ends: e.endsAt,
        },
        at,
      ).state === "open" &&
      mayJoinEvent(access, audienceOf(e)) &&
      !busy.some(
        (g) =>
          g.busy &&
          !isCopyOf(g, e.id) &&
          overlaps({ starts: e.startsAt, ends: e.endsAt }, g),
      ),
  );
}

/**
 * The member's calendar between `from` (included) and `to` (excluded), with
 * the counts the Show choices and the summary boxes carry.
 */
export async function loadCalendarView(
  db: Database,
  memberId: string,
  { from, to, show = "all" }: { from: Date; to: Date; show?: Show },
  deps: MemberGoogleDeps = {},
): Promise<CalendarView> {
  const at = now();
  const access = await loadAccess(db, memberId);
  const hidden = new Set(
    (
      await db
        .select({ id: hiddenChapterCalendars.calendarId })
        .from(hiddenChapterCalendars)
        .where(eq(hiddenChapterCalendars.memberId, memberId))
    ).map((h) => h.id),
  );
  const calendarList = (
    await db
      .select({
        id: calendars.id,
        name: calendars.name,
        color: calendars.color,
        requirementId: calendars.requirementId,
      })
      .from(calendars)
  ).map(({ requirementId, ...c }) => ({
    ...c,
    hidden: hidden.has(c.id),
    isRequirement: requirementId !== null,
  }));

  const visible = (rows: EventRow[]) =>
    rows.filter(
      (e) =>
        canSeeEvent(access, audienceOf(e)) &&
        !(e.calendarId && hidden.has(e.calendarId)),
    );
  const inPeriod = visible(await eventsBetween(db, from, to));
  const upcoming = visible(await eventsBetween(db, at, null));
  const mine = await theirs(db, memberId, [
    ...new Set([...inPeriod, ...upcoming].map((e) => e.id)),
  ]);

  const reading = await isOn(db, "calendar-reading", access);
  const own = reading
    ? await loadOwnEvents(db, memberId, { from, to }, deps)
    : ({ status: "not-connected" } as const);
  const googleEvents = own.status === "ok" ? own.events : [];

  // Fits your free time looks at every upcoming event, whatever the period,
  // so its count matches the summary box.
  let fits: EventRow[] | null = null;
  if (own.status === "ok") {
    const candidates = fitting(upcoming, access, mine.signedUp, [], at);
    const last = Math.max(...candidates.map((e) => e.endsAt.getTime()), 0);
    const busy =
      candidates.length === 0
        ? []
        : await loadOwnEvents(
            db,
            memberId,
            { from: at, to: new Date(last) },
            deps,
          ).then((r) => (r.status === "ok" ? r.events : googleEvents));
    fits = fitting(upcoming, access, mine.signedUp, busy, at);
  }

  const copies = new Set<GoogleEvent>();
  const toEntry = (e: EventRow): ChapterEntry => {
    const own = googleEvents.filter((g) => isCopyOf(g, e.id));
    for (const g of own) copies.add(g);
    const signedUp = mine.signedUp.has(e.id);
    const window = signUpWindow(
      {
        signUpsOpenAt: e.signUpsOpenAt,
        signUpsLockAt: e.signUpsLockAt,
        ends: e.endsAt,
      },
      at,
    ).state;
    const full =
      e.attendanceLimit !== null && e.spotsTaken >= e.attendanceLimit;
    return {
      kind: "chapter",
      eventId: e.id,
      title: e.title,
      starts: e.startsAt,
      ends: e.endsAt,
      allDay: e.allDay,
      calendarId: e.calendarId,
      color: e.color,
      signedUp,
      // Cancelling events isn't built yet: every event is on.
      cancelled: false,
      attendance:
        signedUp && e.endsAt <= at
          ? mine.attended.has(e.id)
            ? "attended"
            : "did-not-attend"
          : null,
      inGoogleCalendar: own.length > 0,
      clash: googleEvents.some(
        (g) =>
          g.busy &&
          !isCopyOf(g, e.id) &&
          overlaps({ starts: e.startsAt, ends: e.endsAt }, g),
      ),
      place: e.locations[0]?.text ?? null,
      calendarName: e.calendarName,
      spotsTaken: e.spotsTaken,
      attendanceLimit: e.attendanceLimit,
      action:
        window !== "open"
          ? null
          : signedUp
            ? "cancel"
            : !full && mayJoinEvent(access, audienceOf(e))
              ? "sign-up"
              : null,
      window,
    };
  };
  const chapter = inPeriod.map(toEntry);
  const google = googleEvents
    .filter((g) => !copies.has(g))
    .map((g): GoogleEntry => ({
      kind: "google",
      title: g.title,
      starts: g.start,
      ends: g.end,
      allDay: g.allDay,
      calendarName: g.calendarName,
    }));

  const fitIds = new Set((fits ?? []).map((e) => e.id));
  const shown = chapter.filter((e) =>
    show === "signed-up"
      ? e.signedUp
      : show === "fits"
        ? fitIds.has(e.eventId)
        : true,
  );
  const entries: Entry[] = [
    ...(show === "fits" && own.status !== "ok" ? [] : google),
    ...shown,
  ].sort(
    (a, b) =>
      a.starts.getTime() - b.starts.getTime() ||
      (a.kind === b.kind ? 0 : a.kind === "google" ? -1 : 1),
  );

  return {
    entries,
    lists: {
      signedUp: upcoming.filter((e) => mine.signedUp.has(e.id)).map(toEntry),
      fits: fits ? fits.map(toEntry) : null,
    },
    calendars: calendarList,
    google: own.status,
    googleCalendars: own.status === "ok" ? own.calendars : [],
    counts: {
      signedUp: upcoming.filter((e) => mine.signedUp.has(e.id)).length,
      fits: fits ? fits.length : null,
    },
  };
}
