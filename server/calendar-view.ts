import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { canSeeCalendar, type AudienceRow } from "./audience.ts";
import { loadCalendarAudiences, whoCanSeeCalendar } from "./calendars.ts";
import { now } from "./clock.ts";
import { closeState } from "./closing.ts";
import type { Database } from "./db/index.ts";
import {
  calendars,
  eventAttendanceDecisions,
  eventChairs,
  eventCredits,
  eventGuests,
  events,
  eventSignUps,
  hiddenChapterCalendars,
  subscribedCalendarEvents,
} from "./db/schema.ts";
import {
  canSeeEvent,
  isFull,
  mayJoinEvent,
  signUpWindow,
  suggestionColumns,
  suggestionOf,
} from "./events.ts";
import { canSignUpNow } from "./event-standing.ts";
import { isOn } from "./features/check.ts";
import {
  loadOwnEvents,
  type GoogleCalendar,
  type GoogleEvent,
  type MemberGoogleDeps,
  type OwnEvents,
} from "./google/member-calendar.ts";
import { googleEventId } from "./google/calendar-sync.ts";
import { eventLink, memberEventId } from "./google/member-copies.ts";
import { loadAccess, type Access } from "./permissions/check.ts";
import { memberProgress } from "./progress.ts";
import { currentTerm } from "./requirements.ts";
import {
  askFirstHint,
  getWaitlistSettings,
  loadWaitlists,
  waitingOn,
  waitlistClosesAt,
  type Waiting,
  type WaitlistEntry,
} from "./waitlist.ts";

// What the Events page's calendar shows a member: the chapter events they can
// see, from the calendars they haven't hidden, with their own Google events
// beside them, read from Google as they look. A Google event that is a copy
// of a chapter event shows once, as the chapter event.

export type Show = "all" | "signed-up" | "fits";

export type Attendance = "attended" | "excused" | "didnt-attend";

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
  /** Their place on its waiting list, or the spot held for them. */
  waiting: Waiting | null;
  /** They're waiting, but may not sign up now, so the list passes them over. */
  passedOver: boolean;
  cancelledAt: Date | null;
  /** Set while the event is only suggested. */
  suggestion: "waiting" | "declined" | null;
  /** Whether the member suggested it themselves. */
  suggestedByMe: boolean;
  /**
   * What closing said of a past sign-up; null until the event is closed, which
   * a close waiting for its second approval isn't yet.
   */
  attendance: Attendance | null;
  /** A copy of it is in their Google Calendar. */
  inGoogleCalendar: boolean;
  /** It overlaps a busy Google event that isn't its own copy. */
  clash: boolean;
  /** The first such Google event, by start; set exactly when `clash` is. */
  clashWith: { title: string; starts: Date; ends: Date } | null;
  /** For the popover and list rows. */
  place: string | null;
  calendarName: string | null;
  spotsTaken: number;
  attendanceLimit: number | null;
  /** What the member can do from the popover, as on the event page. */
  action: "sign-up" | "cancel" | "join" | "accept" | "leave" | null;
  /** How many are on its waiting list; 0 while the list is switched off. */
  waitingCount: number;
  window: "open" | "not-open" | "locked";
  /**
   * When sign-ups open, while they haven't, for an event they could sign up
   * for then: not cancelled, one they may join, and not one they're signed up
   * for or have a spot held at. Someone waiting can still sign up then.
   */
  opensAt: Date | null;
};

export type GoogleEntry = {
  kind: "google";
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
  calendarName: string;
};

/** An event of a calendar HQ only reads: nothing to do with it in HQ. */
export type SubscribedEntry = {
  kind: "subscribed";
  /** HQ's id for its copy. */
  copyId: string;
  calendarId: string;
  calendarName: string;
  color: string;
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
  place: string | null;
  /** Sanitised HTML. */
  description: string | null;
  /** Its page in Google Calendar, only while the calendar is public. */
  link: string | null;
};

export type Entry = ChapterEntry | GoogleEntry | SubscribedEntry;

export type CalendarView = {
  entries: Entry[];
  /**
   * The summary boxes: every upcoming sign-up and waiting-list place, and
   * every event that fits.
   */
  lists: { signedUp: ChapterEntry[]; fits: ChapterEntry[] | null };
  /**
   * The requirement the member is most behind on that some event in
   * `lists.fits` gives credit for, which is the one the list leads with; null
   * when none does or while `lists.fits` is null.
   */
  fitsFirst: { requirementId: string; name: string } | null;
  /** What "Ask me first" means, while members joining a waiting list may choose it. */
  askFirstHint: string | null;
  calendars: {
    id: string;
    name: string;
    color: string;
    hidden: boolean;
    /** A requirement's own calendar. */
    isRequirement: boolean;
    /** A calendar from outside HQ, which HQ only reads. */
    subscribed: boolean;
    /** Everyone in the chapter sees it, so it's public in Google. */
    forEveryone: boolean;
  }[];
  google: "ok" | "not-connected" | "failed" | "access-ended";
  /** The member's own Google calendars, shown or hidden in HQ, while connected. */
  googleCalendars: GoogleCalendar[];
  counts: { signedUp: number; fits: number | null };
};

/**
 * What the calendar and Home use of an event. Every member's visit reads one of
 * these for each event, so it leaves out what neither shows, such as the
 * description, and the sign-ups come as a count.
 */
const eventColumns = {
  id: events.id,
  title: events.title,
  startsAt: events.startsAt,
  endsAt: events.endsAt,
  allDay: events.allDay,
  place: sql<string | null>`${events.locations}->0->>'text'`,
  places: sql<number>`jsonb_array_length(${events.locations})`,
  signUpsOpenAt: events.signUpsOpenAt,
  signUpsLockAt: events.signUpsLockAt,
  attendanceLimit: events.attendanceLimit,
  cancelledAt: events.cancelledAt,
  closedAt: events.closedAt,
  closeApprovedAt: events.closeApprovedAt,
  whoCanSee: events.whoCanSee,
  whoCanSignUp: events.whoCanSignUp,
  organiserMemberId: events.organiserMemberId,
  calendarId: events.calendarId,
  linkId: events.linkId,
  ...suggestionColumns,
};

export type EventRow = Pick<
  typeof events.$inferSelect,
  Exclude<keyof typeof eventColumns, "place" | "places">
> & {
  /** Where it is first, and how many places it has. */
  place: string | null;
  places: number;
  calendarWhoCanSee: "everyone" | AudienceRow[];
  color: string;
  calendarName: string | null;
  spotsTaken: number;
  /** Spots held for members on the waiting list, which nobody else can take. */
  heldSpots: number;
  waitlist: WaitlistEntry[];
  /** The member looking, if they're one of its chairs; no other chair. */
  chairIds: string[];
  /** The member looking, if they're signed up; nobody else who is. */
  signedUpIds: string[];
};

/** From `from` (included) to `to` (excluded), or with no end. */
export type Period = { from: Date; to: Date | null };

const during =
  ({ from, to }: Period) =>
  (e: EventRow) =>
    e.endsAt > from && (!to || e.startsAt < to);

/**
 * The events overlapping any of the periods, soonest first, with the calendar
 * each is on and where the member stands: one read, however much the periods
 * overlap.
 */
export const eventsBetween = (
  db: Database,
  memberId: string,
  audiences: Map<string, AudienceRow[]>,
  ...periods: Period[]
) =>
  eventsWhere(
    db,
    memberId,
    audiences,
    or(
      ...periods.map(({ from, to }) =>
        and(gt(events.endsAt, from), to ? lt(events.startsAt, to) : undefined),
      ),
    ),
  );

/** These events, all read at once. One that doesn't exist is left out. */
export const eventsById = (
  db: Database,
  memberId: string,
  audiences: Map<string, AudienceRow[]>,
  ids: string[],
) => eventsWhere(db, memberId, audiences, inArray(events.id, ids));

async function eventsWhere(
  db: Database,
  memberId: string,
  audiences: Map<string, AudienceRow[]>,
  where: SQL | undefined,
) {
  const rows = await db
    .select(eventColumns)
    .from(events)
    .where(where)
    .orderBy(asc(events.startsAt), asc(events.title), asc(events.id));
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
  const signUps = new Map(
    (
      await db
        .select({
          eventId: eventSignUps.eventId,
          n: count(),
          mine: sql<boolean>`bool_or(${eventSignUps.memberId} = ${memberId})`,
        })
        .from(eventSignUps)
        .where(
          and(
            inArray(eventSignUps.eventId, ids),
            isNull(eventSignUps.cancelledAt),
          ),
        )
        .groupBy(eventSignUps.eventId)
    ).map((s) => [s.eventId, s]),
  );
  // Guests who haven't said no take a spot too.
  const guestSpots = new Map(
    (
      await db
        .select({ eventId: eventGuests.eventId, n: count() })
        .from(eventGuests)
        .where(
          and(inArray(eventGuests.eventId, ids), ne(eventGuests.answer, "no")),
        )
        .groupBy(eventGuests.eventId)
    ).map((g) => [g.eventId, g.n]),
  );
  const chairing = new Set(
    (
      await db
        .select({ eventId: eventChairs.eventId })
        .from(eventChairs)
        .where(
          and(
            inArray(eventChairs.eventId, ids),
            eq(eventChairs.memberId, memberId),
          ),
        )
    ).map((c) => c.eventId),
  );
  const waitlists = await loadWaitlists(db, ids);
  const mainOf = new Map(mains.map((m) => [m.eventId, m.calendarId]));
  return rows.map((e): EventRow => {
    const calendarId = e.calendarId ?? mainOf.get(e.id) ?? null;
    const signedUp = signUps.get(e.id);
    return {
      ...e,
      calendarId,
      calendarWhoCanSee: whoCanSeeCalendar(audiences, calendarId),
      color: (calendarId && known.get(calendarId)?.color) || "gray",
      calendarName: (calendarId && known.get(calendarId)?.name) || null,
      signedUpIds: signedUp?.mine ? [memberId] : [],
      spotsTaken: (signedUp?.n ?? 0) + (guestSpots.get(e.id) ?? 0),
      heldSpots: (waitlists.get(e.id) ?? []).filter((w) => w.holdUntil).length,
      waitlist: waitlists.get(e.id) ?? [],
      chairIds: chairing.has(e.id) ? [memberId] : [],
    };
  });
}

export const audienceOf = (e: EventRow) => ({
  whoCanSee: e.whoCanSee ?? ("everyone" as const),
  calendarId: e.calendarId,
  calendarWhoCanSee: e.calendarWhoCanSee,
  signedUpIds: e.signedUpIds,
  whoCanSignUp: e.whoCanSignUp ?? ("everyone-who-can-see" as const),
  organiserId: e.organiserMemberId,
  chairIds: e.chairIds,
  suggestion: suggestionOf(e),
});

/**
 * A Google event that is the member's copy of the chapter event: one HQ
 * added (by its id), one saved from the public calendar or the file (by the
 * chapter event's iCalendar UID), or one added through Google's link (by
 * HQ's link in its description).
 */
function isCopyOf(
  google: GoogleEvent,
  eventId: string,
  memberId: string,
): boolean {
  return (
    google.id === memberEventId(eventId, memberId) ||
    google.iCalUID === `${googleEventId(eventId)}@google.com` ||
    (google.description ?? "").includes(eventLink(eventId))
  );
}

const overlaps = (
  a: { starts: Date; ends: Date },
  b: { start: Date; end: Date },
) => a.starts < b.end && b.start < a.ends;

/**
 * The busy Google event, starting first, that overlaps the event and isn't
 * the member's own copy of it.
 */
export function firstClash(
  busy: GoogleEvent[],
  event: { id: string; starts: Date; ends: Date },
  memberId: string,
): GoogleEvent | undefined {
  return busy
    .filter(
      (g) => g.busy && !isCopyOf(g, event.id, memberId) && overlaps(event, g),
    )
    .sort((a, b) => a.start.getTime() - b.start.getTime())[0];
}

export const closesAt = (e: EventRow) =>
  waitlistClosesAt({ signUpsLockAt: e.signUpsLockAt, starts: e.startsAt });

const span = (e: EventRow) => ({
  id: e.id,
  starts: e.startsAt,
  ends: e.endsAt,
});

/**
 * Where the member stands on these events: the ones they're signed up for,
 * cancelled sign-ups left out, and the ones they're waiting for a spot at.
 * Together, `has`, they're what the member means to go to, without the ones
 * where the waiting list passes them over because they may not sign up now.
 */
export async function theirs(
  db: Database,
  memberId: string,
  access: Access,
  rows: EventRow[],
  at: Date,
) {
  const signedUp = new Set(
    rows.filter((e) => e.signedUpIds.includes(memberId)).map((e) => e.id),
  );
  const waiting = new Map<string, Waiting>();
  if (await isOn(db, "waiting-list", access)) {
    for (const e of rows) {
      const place = waitingOn(
        {
          starts: e.startsAt,
          signUpsLockAt: e.signUpsLockAt,
          closedAt: e.closedAt,
          cancelled: e.cancelledAt !== null,
        },
        e.waitlist,
        memberId,
        at,
      );
      if (place && !signedUp.has(e.id)) waiting.set(e.id, place);
    }
  }
  const passedOver = new Set(
    rows
      .filter(
        (e) =>
          waiting.get(e.id)?.kind === "waiting" &&
          !mayJoinEvent(access, audienceOf(e)),
      )
      .map((e) => e.id),
  );
  const has = (e: EventRow) =>
    signedUp.has(e.id) || (waiting.has(e.id) && !passedOver.has(e.id));
  return { signedUp, waiting, passedOver, has };
}

/**
 * What closing said of each event the member signed up for, among those that
 * are closed: an open one, or one waiting for approval, says nothing.
 */
async function attendanceAt(
  db: Database,
  memberId: string,
  rows: EventRow[],
  signedUp: Set<string>,
): Promise<Map<string, Attendance>> {
  const ids = rows
    .filter(
      (e) => signedUp.has(e.id) && !e.cancelledAt && closeState(e) === "closed",
    )
    .map((e) => e.id);
  if (ids.length === 0) return new Map();
  const decisions = await db
    .select({
      eventId: eventAttendanceDecisions.eventId,
      decision: eventAttendanceDecisions.decision,
    })
    .from(eventAttendanceDecisions)
    .where(
      and(
        eq(eventAttendanceDecisions.memberId, memberId),
        inArray(eventAttendanceDecisions.eventId, ids),
      ),
    );
  const decided = new Map(decisions.map((d) => [d.eventId, d.decision]));
  return new Map(
    ids.map((id) => {
      const decision = decided.get(id);
      return [
        id,
        decision === "approved"
          ? "attended"
          : decision === "excused"
            ? "excused"
            : "didnt-attend",
      ];
    }),
  );
}

/**
 * Upcoming events still on, open and with room left, that the member may sign
 * up for, isn't signed up or waiting for, and that don't clash with their busy
 * Google events.
 */
function fitting(
  rows: EventRow[],
  access: Access,
  memberId: string,
  has: (e: EventRow) => boolean,
  busy: GoogleEvent[],
  at: Date,
) {
  return rows.filter(
    (e) =>
      e.startsAt > at &&
      !e.cancelledAt &&
      !has(e) &&
      signUpWindow(
        {
          signUpsOpenAt: e.signUpsOpenAt,
          signUpsLockAt: e.signUpsLockAt,
          ends: e.endsAt,
        },
        at,
      ).state === "open" &&
      !isFull(e) &&
      mayJoinEvent(access, audienceOf(e)) &&
      !firstClash(busy, span(e), memberId),
  );
}

/**
 * The events in the order the member needs them: those that give credit for
 * the requirement they're most behind on, then the next most behind, then the
 * rest, each group by start time. `leadsWith` is the most behind requirement
 * that any of the events gives credit for.
 */
async function byNeed(db: Database, memberId: string, fits: EventRow[]) {
  const term = fits.length ? await currentTerm(db) : null;
  const behind = term
    ? (await memberProgress(db, { memberId, termId: term.id })).filter(
        (r) => r.status === "behind",
      )
    : [];
  const rank = new Map<string, number>();
  if (behind.length) {
    const place = new Map(behind.map((r, i) => [r.requirementId, i]));
    const credited = await db
      .select({
        eventId: eventCredits.eventId,
        requirementId: eventCredits.requirementId,
      })
      .from(eventCredits)
      .where(
        and(
          inArray(
            eventCredits.eventId,
            fits.map((e) => e.id),
          ),
          eq(eventCredits.kind, "attending"),
        ),
      );
    for (const c of credited) {
      const i = place.get(c.requirementId);
      if (i !== undefined) {
        rank.set(c.eventId, Math.min(rank.get(c.eventId) ?? i, i));
      }
    }
  }
  const first = rank.size ? behind[Math.min(...rank.values())]! : null;
  return {
    fits: [...fits].sort(
      (a, b) =>
        (rank.get(a.id) ?? behind.length) - (rank.get(b.id) ?? behind.length) ||
        a.startsAt.getTime() - b.startsAt.getTime() ||
        a.title.localeCompare(b.title),
    ),
    leadsWith: first && {
      requirementId: first.requirementId,
      name: first.name,
    },
  };
}

/**
 * Which chapter events a member sees: the calendars they've hidden, every
 * calendar's audience, `visible`, which keeps the events they may see, and
 * `onShown`, whether an event's calendar isn't one they've hidden. Hiding a
 * calendar tidies the view, so it never hides an event they've signed up for
 * or are waiting for a spot at.
 */
export async function whatTheySee(
  db: Database,
  memberId: string,
  access: Access,
) {
  const hidden = new Set(
    (
      await db
        .select({ id: hiddenChapterCalendars.calendarId })
        .from(hiddenChapterCalendars)
        .where(eq(hiddenChapterCalendars.memberId, memberId))
    ).map((h) => h.id),
  );
  const audiences = await loadCalendarAudiences(db);
  const visible = (rows: EventRow[]) =>
    rows.filter(
      (e) =>
        canSeeEvent(access, audienceOf(e)) &&
        // A declined suggestion stays only on its suggester's calendar.
        (e.suggestionState !== "declined" ||
          e.suggestedByMemberId === memberId),
    );
  const onShown = (e: EventRow) => !(e.calendarId && hidden.has(e.calendarId));
  return { hidden, audiences, visible, onShown };
}

/** A chapter event on Home: what its rows show. */
export type UpcomingEvent = {
  id: string;
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
  place: string | null;
  spotsTaken: number;
  attendanceLimit: number | null;
};

/** Whether the member has a spot, waits for one, or has one held for them. */
export type OwnEvent = UpcomingEvent & {
  standing: "signed-up" | Waiting["kind"];
  /** When the spot held for them runs out, while one is. */
  heldUntil: Date | null;
};

/**
 * The events that haven't ended yet and the member may see, soonest first,
 * split into the ones they're signed up or waiting for and the ones they could
 * sign up for now: open, not cancelled, with room, and allowed by who can sign
 * up. An event is only ever in one of the two.
 */
export async function loadUpcomingEvents(
  db: Database,
  memberId: string,
  access: Access,
): Promise<{ signedUp: OwnEvent[]; open: UpcomingEvent[] }> {
  const at = now();
  const { visible, onShown, audiences } = await whatTheySee(
    db,
    memberId,
    access,
  );
  const upcoming = visible(
    await eventsBetween(db, memberId, audiences, { from: at, to: null }),
  )
    .filter((e) => !e.cancelledAt && !e.suggestionState)
    .sort(
      (a, b) =>
        a.startsAt.getTime() - b.startsAt.getTime() ||
        a.title.localeCompare(b.title),
    );
  const mine = await theirs(db, memberId, access, upcoming, at);
  const row = (e: EventRow): UpcomingEvent => ({
    id: e.id,
    title: e.title,
    starts: e.startsAt,
    ends: e.endsAt,
    allDay: e.allDay,
    place: e.place,
    spotsTaken: e.spotsTaken,
    attendanceLimit: e.attendanceLimit,
  });
  return {
    signedUp: upcoming.filter(mine.has).map((e) => {
      const waiting = mine.waiting.get(e.id);
      return {
        ...row(e),
        standing: waiting?.kind ?? "signed-up",
        heldUntil: waiting?.kind === "held" ? waiting.until : null,
      };
    }),
    open: upcoming
      .filter(
        (e) =>
          !mine.has(e) &&
          onShown(e) &&
          signUpWindow(
            {
              signUpsOpenAt: e.signUpsOpenAt,
              signUpsLockAt: e.signUpsLockAt,
              ends: e.endsAt,
            },
            at,
          ).state === "open" &&
          !isFull(e) &&
          mayJoinEvent(access, audienceOf(e)),
      )
      .map(row),
  };
}

/**
 * The member's calendar between `from` (included) and `to` (excluded), with
 * the counts the Show choices and the summary boxes carry. With `only`, its
 * entries are those chapter events and nothing else, on hidden calendars too.
 */
export async function loadCalendarView(
  db: Database,
  memberId: string,
  {
    from,
    to,
    show = "all",
    only,
  }: { from: Date; to: Date; show?: Show; only?: ReadonlySet<string> },
  deps: MemberGoogleDeps = {},
): Promise<CalendarView> {
  const at = now();
  const access = await loadAccess(db, memberId);
  const { hidden, audiences, visible, onShown } = await whatTheySee(
    db,
    memberId,
    access,
  );
  const calendarList = (
    await db
      .select({
        id: calendars.id,
        name: calendars.name,
        color: calendars.color,
        requirementId: calendars.requirementId,
        subscribedGoogleId: calendars.subscribedGoogleId,
        public: calendars.subscribedPublic,
      })
      .from(calendars)
  ).filter((c) =>
    canSeeCalendar(access, {
      audience: whoCanSeeCalendar(audiences, c.id),
    }),
  );
  const theirCalendars = (await isOn(db, "subscribed-calendars", access))
    ? new Map(
        calendarList.filter((c) => c.subscribedGoogleId).map((c) => [c.id, c]),
      )
    : new Map<string, (typeof calendarList)[number]>();
  const theirShown = [...theirCalendars.keys()].filter((id) => !hidden.has(id));
  const theirEvents =
    show !== "all" || only || theirShown.length === 0
      ? []
      : await db
          .select()
          .from(subscribedCalendarEvents)
          .where(
            and(
              inArray(subscribedCalendarEvents.calendarId, theirShown),
              gt(subscribedCalendarEvents.endsAt, from),
              lt(subscribedCalendarEvents.startsAt, to),
            ),
          )
          .orderBy(asc(subscribedCalendarEvents.startsAt));
  const subscribed = theirEvents.map((e): SubscribedEntry => {
    const calendar = theirCalendars.get(e.calendarId)!;
    return {
      kind: "subscribed",
      copyId: e.id,
      calendarId: calendar.id,
      calendarName: calendar.name,
      color: calendar.color,
      title: e.title ?? "Untitled event",
      starts: e.startsAt,
      ends: e.endsAt,
      allDay: e.allDay,
      place: e.location,
      description: e.description,
      link: calendar.public ? e.htmlLink : null,
    };
  });

  const period = { from, to };
  const stillToCome = { from: at, to: null };
  const loaded = visible(
    await eventsBetween(db, memberId, audiences, period, stillToCome),
  );
  const allInPeriod = loaded.filter(during(period));
  const upcoming = loaded.filter(
    (e) => during(stillToCome)(e) && !e.suggestionState,
  );
  const mine = await theirs(db, memberId, access, loaded, at);
  const inPeriod = allInPeriod.filter((e) =>
    only ? only.has(e.id) : onShown(e) || (show === "signed-up" && mine.has(e)),
  );

  const attendance = await attendanceAt(db, memberId, inPeriod, mine.signedUp);

  const reading = await isOn(db, "calendar-reading", access);
  const waitlistOn = await isOn(db, "waiting-list", access);
  let own: OwnEvents = reading
    ? await loadOwnEvents(db, memberId, { from, to }, deps)
    : { status: "not-connected" };

  // Fits your free time looks at every upcoming event, whatever the period,
  // so its count matches the summary box.
  let fits: EventRow[] | null = null;
  let fitsFirst: CalendarView["fitsFirst"] = null;
  if (own.status === "ok") {
    const couldFit = upcoming.filter(onShown);
    const candidates = fitting(couldFit, access, memberId, mine.has, [], at);
    const last = Math.max(...candidates.map((e) => e.endsAt.getTime()), 0);
    const busy: OwnEvents =
      candidates.length === 0
        ? { ...own, events: [], busyEvents: [] }
        : await loadOwnEvents(
            db,
            memberId,
            { from: at, to: new Date(last) },
            deps,
          );
    if (busy.status === "ok") {
      ({ fits, leadsWith: fitsFirst } = await byNeed(
        db,
        memberId,
        fitting(couldFit, access, memberId, mine.has, busy.busyEvents, at),
      ));
    } else {
      // Without every busy time nothing can be said to fit, so Google counts
      // as not read at all: the page has one message for that.
      own = busy;
    }
  }
  const googleEvents = own.status === "ok" ? own.events : [];
  // Clashes come from the calendars counted as busy, whether or not they're hidden in the Filter; hidden ones just aren't listed.
  const busyGoogleEvents = own.status === "ok" ? own.busyEvents : [];

  const copies = new Set<GoogleEvent>();
  const toEntry = (e: EventRow): ChapterEntry => {
    const own = googleEvents.filter((g) => isCopyOf(g, e.id, memberId));
    for (const g of own) copies.add(g);
    const signedUp = mine.signedUp.has(e.id);
    const waiting = mine.waiting.get(e.id) ?? null;
    const signUps = signUpWindow(
      {
        signUpsOpenAt: e.signUpsOpenAt,
        signUpsLockAt: e.signUpsLockAt,
        ends: e.endsAt,
      },
      at,
    );
    const window = signUps.state;
    // A cancelled or suggested event takes no time and offers nothing to do.
    const clashing =
      e.cancelledAt || e.suggestionState
        ? undefined
        : firstClash(busyGoogleEvents, span(e), memberId);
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
      waiting,
      passedOver: mine.passedOver.has(e.id),
      cancelledAt: e.cancelledAt,
      suggestion: suggestionOf(e)?.state ?? null,
      suggestedByMe: e.suggestedByMemberId === memberId,
      attendance: attendance.get(e.id) ?? null,
      inGoogleCalendar: own.length > 0,
      clash: !!clashing,
      clashWith: clashing
        ? { title: clashing.title, starts: clashing.start, ends: clashing.end }
        : null,
      place: e.place,
      calendarName: e.calendarName,
      spotsTaken: e.spotsTaken,
      attendanceLimit: e.attendanceLimit,
      action: waiting
        ? waiting.kind === "held"
          ? "accept"
          : canSignUpNow(access, { ...e, ...audienceOf(e), ends: e.endsAt }, at)
            ? "sign-up"
            : "leave"
        : e.cancelledAt || e.suggestionState || window !== "open"
          ? null
          : signedUp
            ? "cancel"
            : !mayJoinEvent(access, audienceOf(e))
              ? null
              : !isFull(e)
                ? "sign-up"
                : waitlistOn && at < closesAt(e)
                  ? "join"
                  : null,
      waitingCount: waitlistOn ? e.waitlist.length : 0,
      window,
      opensAt:
        signUps.state === "not-open" &&
        !signedUp &&
        waiting?.kind !== "held" &&
        !e.cancelledAt &&
        !e.suggestionState &&
        mayJoinEvent(access, audienceOf(e))
          ? signUps.opensAt
          : null,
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
      ? e.signedUp || (e.waiting !== null && !e.passedOver)
      : show === "fits"
        ? fitIds.has(e.eventId)
        : true,
  );
  const entries: Entry[] = [
    ...(only || (show === "fits" && own.status !== "ok") ? [] : google),
    ...shown,
    ...subscribed,
  ].sort(
    (a, b) =>
      a.starts.getTime() - b.starts.getTime() ||
      (a.kind === b.kind ? 0 : a.kind === "google" ? -1 : 1),
  );

  return {
    entries,
    lists: {
      signedUp: upcoming.filter(mine.has).map(toEntry),
      fits: fits ? fits.map(toEntry) : null,
    },
    fitsFirst,
    askFirstHint: waitlistOn
      ? askFirstHint(await getWaitlistSettings(db))
      : null,
    calendars: calendarList
      .filter((c) => !c.subscribedGoogleId || theirCalendars.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        hidden: hidden.has(c.id),
        isRequirement: c.requirementId !== null,
        subscribed: c.subscribedGoogleId !== null,
        forEveryone: whoCanSeeCalendar(audiences, c.id) === "everyone",
      })),
    google: own.status,
    googleCalendars: own.status === "ok" ? own.calendars : [],
    counts: {
      signedUp: upcoming.filter(mine.has).length,
      fits: fits ? fits.length : null,
    },
  };
}
