import { formatPhone } from "../lib/phone.ts";
import { TZDate } from "@date-fns/tz";
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  max,
  or,
} from "drizzle-orm";
import {
  checkInClosesAt,
  checkInOpensAt,
  type CheckInCloses,
  type CheckInOpens,
} from "../lib/check-in-times.ts";
import type { EventReminder } from "../lib/event-reminder.ts";
import { linkKind, type LinkKind } from "../lib/locations.ts";
import type { Repeat } from "../lib/repeat.ts";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import { richTextFileIds, withImageLinks } from "../lib/rich-text.ts";
import { canSeeCalendar, reachesMember, type AudienceRow } from "./audience.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  calendarAudiences,
  calendars,
  eventAttendance,
  eventChairCredits,
  eventChairs,
  eventCredits,
  eventGuests,
  events,
  eventSeries,
  eventSignUps,
  eventWaitlist,
  members,
  requirements,
  storedFiles,
  type EventAudience,
} from "./db/schema.ts";
import { rosterVisibility } from "./members/roster.ts";
import { canEditCalendar, type Access } from "./permissions/check.ts";
import { profileViewer } from "./profile-fields.ts";
import type { Kind } from "./requirements.ts";
import { signDownload } from "./storage/client.ts";
import { allIn } from "./in-turn.ts";

// Reading events. Changes go through server/actions/events.ts.

export const CREDIT_KINDS = ["attending", "running", "driving"] as const;
export type CreditKind = (typeof CREDIT_KINDS)[number];

export type CreditRow = {
  requirementId: string;
  amount: number;
  main: boolean;
};

export type SignUp = {
  memberId: string;
  note: string | null;
  /** Everyone signed up reads the note, not only the organiser and chairs. */
  noteForEveryone: boolean;
  cancelled: boolean;
};

/** Someone on the sign-up list who isn't a member: added by name, with an email when Google invites them. */
export type Guest = {
  id: string;
  name: string;
  email: string | null;
  answer: GuestAnswer;
};

export const GUEST_ANSWERS = ["needs-action", "yes", "no", "maybe"] as const;
export type GuestAnswer = (typeof GUEST_ANSWERS)[number];

/** What one member sent: a summary, or the two times. */
export type SentAttendance = {
  memberId: string;
  summary: string | null;
  arrived: string | null;
  left: string | null;
};

/**
 * Where a suggested event stands until an editor of its calendar approves it:
 * waiting for one, or declined. Approving makes it an ordinary event.
 */
export type Suggestion = {
  state: "waiting" | "declined";
  byId: string | null;
  /** Who declined it, when and why; all null while it waits. */
  decidedById: string | null;
  decidedAt: Date | null;
  reason: string | null;
};

/** The suggestion in an event's row, or null for an ordinary event. */
export function suggestionOf(
  row: Pick<
    typeof events.$inferSelect,
    | "suggestionState"
    | "suggestedByMemberId"
    | "suggestionDecidedByMemberId"
    | "suggestionDecidedAt"
    | "suggestionDeclineReason"
  >,
): Suggestion | null {
  if (!row.suggestionState) return null;
  return {
    state: row.suggestionState as Suggestion["state"],
    byId: row.suggestedByMemberId,
    decidedById: row.suggestionDecidedByMemberId,
    decidedAt: row.suggestionDecidedAt,
    reason: row.suggestionDeclineReason,
  };
}

/** What `suggestionOf` reads, for a query that picks its columns. */
export const suggestionColumns = {
  suggestionState: events.suggestionState,
  suggestedByMemberId: events.suggestedByMemberId,
  suggestionDecidedByMemberId: events.suggestionDecidedByMemberId,
  suggestionDecidedAt: events.suggestionDecidedAt,
  suggestionDeclineReason: events.suggestionDeclineReason,
};

/**
 * Put in the `where` of anything that lists, counts or acts on events: a
 * suggested one isn't on the calendar until it's approved.
 */
export const notSuggested = isNull(events.suggestionState);

/** Refuses what only an event on the calendar can have: sign-ups, guests, closing. */
export const NOT_ON_CALENDAR = "This event isn't on the calendar yet.";

export type EventDetail = {
  id: string;
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
  /** How the series this date belongs to repeats; "none" for one event. */
  repeat: "none" | Repeat;
  seriesId: string | null;
  /** This date of a series was changed on its own. */
  changedAlone: boolean;
  /** Who cancelled it, when and what they told everyone; null while it's on. */
  cancelled: {
    at: Date;
    byId: string | null;
    message: string | null;
  } | null;
  /** Set while it's only suggested; see Suggestion. */
  suggestion: Suggestion | null;
  whoCanSee: "everyone" | EventAudience;
  whoCanSignUp: "everyone-who-can-see" | EventAudience;
  organiserId: string | null;
  chairIds: string[];
  /** Extra credit chosen for chairs, in each requirement's unit. */
  chairCredits: ChairCredit[];
  /** The chairs who volunteered, among chairIds. */
  volunteerIds: string[];
  /** Everyone who has signed up and not cancelled. */
  signedUpIds: string[];
  /** Everyone who ever signed up, cancelled included, in the order they did. */
  signUps: SignUp[];
  /** Guests in the order they were added, those who answered "No" included. */
  guests: Guest[];
  /** When guests' answers were last read from Google; null if never. */
  guestAnswersReadAt: Date | null;
  /** Spots in use against the attendance limit: members signed up, and guests. */
  spotsTaken: number;
  /**
   * Spots held for members on the waiting list who were asked first: taken
   * for everyone else until they answer.
   */
  heldSpots: number;
  /** Room for this many volunteer chairs; null when members can't volunteer. */
  volunteerChairs: number | null;
  attendanceLimit: number | null;
  signUpsOpenAt: Date | null;
  signUpsLockAt: Date | null;
  /** When members signed up are reminded; see lib/event-reminder.ts. */
  reminder: EventReminder;
  createdAt: Date;
  checkInOpens: CheckInOpens;
  checkInCloses: CheckInCloses;
  /** Whether members can type the check-in code. */
  offersTypedCode: boolean;
  checkInOpensAt: Date;
  checkInClosesAt: Date;
  closedAt: Date | null;
  closedById: string | null;
  /** When the close was approved: with the close itself when no second approval was needed. */
  closeApprovedAt: Date | null;
  /** What members sent for the closer, the latest version of each. */
  attendance: SentAttendance[];
  locations: { text: string; note: string | null; label: LinkKind | null }[];
  descriptionHtml: string;
  mainRequirementId: string | null;
  /**
   * The calendar it's on: the one its organiser picked, or its main
   * requirement's.
   */
  calendarId: string | null;
  /** The calendar its organiser picked; null while it follows its main requirement's. */
  pickedCalendarId: string | null;
  /** Who can see that calendar; the event's own Who can see it narrows it. */
  calendarWhoCanSee: "everyone" | AudienceRow[];
  /** It stays off public Google calendars. */
  keepOffPublic: boolean;
  attendCredit: CreditRow[];
  runCredit: CreditRow[];
  driverCredit: CreditRow[];
};

/** Extra credit an organiser chose for one chair, in the requirement's unit. */
export type ChairCredit = {
  memberId: string;
  requirementId: string;
  amount: number;
};

/** One event with its credit, chairs and sign-ups, or null when there's none. */
export async function getEvent(
  db: Database,
  id: string,
): Promise<EventDetail | null> {
  const [event] = await db.select().from(events).where(eq(events.id, id));
  if (!event) return null;
  const [series] = event.seriesId
    ? await db
        .select({ repeat: eventSeries.repeat })
        .from(eventSeries)
        .where(eq(eventSeries.id, event.seriesId))
    : [];
  // One after another: inside a transaction they share one connection.
  const credits = await db
    .select()
    .from(eventCredits)
    .where(eq(eventCredits.eventId, id))
    .orderBy(asc(eventCredits.position));
  const chairs = await db
    .select()
    .from(eventChairs)
    .where(eq(eventChairs.eventId, id));
  const chairCredits = await db
    .select({
      memberId: eventChairCredits.memberId,
      requirementId: eventChairCredits.requirementId,
      amount: eventChairCredits.amount,
    })
    .from(eventChairCredits)
    .where(eq(eventChairCredits.eventId, id));
  const signUps = await db
    .select({
      memberId: eventSignUps.memberId,
      note: eventSignUps.note,
      noteForEveryone: eventSignUps.noteForEveryone,
      cancelledAt: eventSignUps.cancelledAt,
    })
    .from(eventSignUps)
    .where(eq(eventSignUps.eventId, id))
    .orderBy(asc(eventSignUps.createdAt));
  const guests = await db
    .select({
      id: eventGuests.id,
      name: eventGuests.name,
      email: eventGuests.email,
      answer: eventGuests.answer,
    })
    .from(eventGuests)
    .where(eq(eventGuests.eventId, id))
    .orderBy(asc(eventGuests.addedAt), asc(eventGuests.id));
  const attendance = await db
    .select({
      memberId: eventAttendance.memberId,
      summary: eventAttendance.summary,
      arrived: eventAttendance.arrived,
      left: eventAttendance.left,
    })
    .from(eventAttendance)
    .where(eq(eventAttendance.eventId, id));
  const rows = (kind: CreditKind) =>
    credits
      .filter((c) => c.kind === kind)
      .map((c) => ({
        requirementId: c.requirementId,
        amount: c.amount,
        main: kind === "attending" && c.position === 0,
      }));
  const attendCredit = rows("attending");
  const signedUpIds = signUps
    .filter((s) => !s.cancelledAt)
    .map((s) => s.memberId);
  const mainRequirementId =
    attendCredit.find((c) => c.main)?.requirementId ?? null;
  const [mainCalendar] =
    event.calendarId || !mainRequirementId
      ? []
      : await db
          .select({ id: calendars.id })
          .from(calendars)
          .where(eq(calendars.requirementId, mainRequirementId));
  const calendarId = event.calendarId ?? mainCalendar?.id ?? null;
  const calendarRows = calendarId
    ? await db
        .select({
          accountTypeId: calendarAudiences.accountTypeId,
          groupId: calendarAudiences.groupId,
          positionId: calendarAudiences.positionId,
          memberId: calendarAudiences.memberId,
        })
        .from(calendarAudiences)
        .where(eq(calendarAudiences.calendarId, calendarId))
    : [];
  return {
    id: event.id,
    title: event.title,
    starts: event.startsAt,
    ends: event.endsAt,
    allDay: event.allDay,
    repeat: series?.repeat ?? "none",
    seriesId: event.seriesId,
    changedAlone: event.changedAlone,
    cancelled: event.cancelledAt
      ? {
          at: event.cancelledAt,
          byId: event.cancelledByMemberId,
          message: event.cancelMessage,
        }
      : null,
    suggestion: suggestionOf(event),
    whoCanSee: event.whoCanSee ?? "everyone",
    whoCanSignUp: event.whoCanSignUp ?? "everyone-who-can-see",
    organiserId: event.organiserMemberId,
    chairIds: chairs.map((c) => c.memberId),
    chairCredits,
    volunteerIds: chairs.filter((c) => c.volunteered).map((c) => c.memberId),
    signedUpIds,
    // The table's check keeps the answer to the four words.
    guests: guests as Guest[],
    guestAnswersReadAt: event.guestAnswersReadAt,
    spotsTaken: countSpots(
      signedUpIds.length,
      guests.map((g) => ({ declined: g.answer === "no" })),
    ),
    heldSpots: await db.$count(
      eventWaitlist,
      and(eq(eventWaitlist.eventId, id), isNotNull(eventWaitlist.holdUntil)),
    ),
    signUps: signUps.map((s) => ({
      memberId: s.memberId,
      note: s.note,
      noteForEveryone: s.noteForEveryone,
      cancelled: s.cancelledAt !== null,
    })),
    volunteerChairs: event.volunteerChairs,
    attendanceLimit: event.attendanceLimit,
    signUpsOpenAt: event.signUpsOpenAt,
    signUpsLockAt: event.signUpsLockAt,
    reminder: event.reminder as EventReminder,
    createdAt: event.createdAt,
    checkInOpens: event.checkInOpens as CheckInOpens,
    checkInCloses: event.checkInCloses as CheckInCloses,
    offersTypedCode: event.offersTypedCode,
    checkInOpensAt: checkInOpensAt(
      { starts: event.startsAt, ends: event.endsAt },
      event.checkInOpens as CheckInOpens,
    ),
    checkInClosesAt: checkInClosesAt(
      { starts: event.startsAt, ends: event.endsAt },
      event.checkInCloses as CheckInCloses,
    ),
    closedAt: event.closedAt,
    closedById: event.closedByMemberId,
    closeApprovedAt: event.closeApprovedAt,
    attendance,
    locations: event.locations.map((l) => ({
      text: l.text,
      note: l.note,
      label: linkKind(l.text),
    })),
    descriptionHtml: event.description,
    mainRequirementId,
    calendarId,
    pickedCalendarId: event.calendarId,
    calendarWhoCanSee: calendarRows.length ? calendarRows : "everyone",
    keepOffPublic: event.keepOffPublic,
    attendCredit,
    runCredit: rows("running"),
    driverCredit: rows("driving"),
  };
}

/** Events still to come with chair credit chosen, soonest first. */
export async function upcomingWithChairCredit(db: Database) {
  return db
    .selectDistinct({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
    })
    .from(events)
    .innerJoin(eventChairCredits, eq(eventChairCredits.eventId, events.id))
    .where(and(gt(events.startsAt, now()), countsTowardProgress))
    .orderBy(asc(events.startsAt), asc(events.id));
}

/**
 * The events still to come that the member is signed up for or waiting for a
 * spot at, soonest first. One that has started is part of their history.
 */
export async function upcomingPlaces(
  db: Database,
  memberId: string,
): Promise<{ id: string; title: string; startsAt: Date }[]> {
  return db
    .select({ id: events.id, title: events.title, startsAt: events.startsAt })
    .from(events)
    .where(
      and(
        gt(events.startsAt, now()),
        countsTowardProgress,
        or(
          inArray(
            events.id,
            db
              .select({ id: eventSignUps.eventId })
              .from(eventSignUps)
              .where(
                and(
                  eq(eventSignUps.memberId, memberId),
                  isNull(eventSignUps.cancelledAt),
                ),
              ),
          ),
          inArray(
            events.id,
            db
              .select({ id: eventWaitlist.eventId })
              .from(eventWaitlist)
              .where(eq(eventWaitlist.memberId, memberId)),
          ),
        ),
      ),
    )
    .orderBy(asc(events.startsAt), asc(events.id));
}

/** Put in the `where` of anything that adds up events: a cancelled or suggested one never counts. */
export const countsTowardProgress = and(
  isNull(events.cancelledAt),
  notSuggested,
);

/** How many events a series has and when its last one starts. */
export async function seriesSummary(
  db: Database,
  seriesId: string,
): Promise<{ events: number; lastStarts: Date }> {
  const [row] = await db
    .select({ events: count(), lastStarts: max(events.startsAt) })
    .from(events)
    .where(eq(events.seriesId, seriesId));
  return { events: row!.events, lastStarts: row!.lastStarts! };
}

/**
 * Whether they're the event's organiser or one of its chairs, who run
 * check-in, add guests and close it. Nobody runs one that's only suggested.
 */
export function runsEvent(
  access: Access,
  event: Pick<EventDetail, "organiserId" | "chairIds"> & MaybeSuggested,
): boolean {
  return (
    !event.suggestion &&
    (event.organiserId === access.memberId ||
      event.chairIds.includes(access.memberId))
  );
}

type MaybeSuggested = { suggestion: Pick<Suggestion, "byId"> | null };

/**
 * Whether they may change, cancel and delete the event: its calendar's
 * editors and whoever has Edit all calendars, and its organiser and chairs
 * while the chapter lets them. A suggested one, also whoever suggested it.
 */
export function canEditEvent(
  access: Access,
  event: Pick<EventDetail, "calendarId" | "organiserId" | "chairIds"> &
    MaybeSuggested,
): boolean {
  return (
    canEditCalendar(access, event.calendarId) ||
    event.suggestion?.byId === access.memberId ||
    (access.chairsCanEdit && runsEvent(access, event))
  );
}

export type SignUpWindow =
  | { state: "not-open"; opensAt: Date }
  | { state: "open"; locksAt: Date }
  | { state: "locked" };

/**
 * Whether members can sign up or cancel at this moment. With no lock time
 * set, sign-ups lock when the event ends.
 */
export function signUpWindow(
  event: Pick<EventDetail, "signUpsOpenAt" | "signUpsLockAt" | "ends">,
  at: Date,
): SignUpWindow {
  const locksAt = event.signUpsLockAt ?? event.ends;
  if (at >= locksAt) return { state: "locked" };
  if (event.signUpsOpenAt && at < event.signUpsOpenAt) {
    return { state: "not-open", opensAt: event.signUpsOpenAt };
  }
  return { state: "open", locksAt };
}

/**
 * Spots in use: every member signed up and every guest, except a guest who
 * has answered "No".
 */
export function countSpots(
  signedUp: number,
  guests: { declined: boolean }[],
): number {
  return signedUp + guests.filter((g) => !g.declined).length;
}

/**
 * Whether the attendance limit is reached, counting spots held for members
 * on the waiting list. With no limit, never.
 */
export function isFull(
  event: Pick<EventDetail, "attendanceLimit" | "spotsTaken"> &
    Partial<Pick<EventDetail, "heldSpots">>,
): boolean {
  return (
    event.attendanceLimit !== null &&
    event.spotsTaken + (event.heldSpots ?? 0) >= event.attendanceLimit
  );
}

/**
 * Whether the member may see the event at all: they see its calendar, and
 * its own Who can see it includes them, so an event can only narrow its
 * calendar's audience. Someone signed up keeps seeing it when its calendar
 * stops being for them. Those who run it, and anyone who can edit it,
 * always can. A suggested one is only for whoever suggested it and those who
 * can edit its calendar.
 */
export function canSeeEvent(
  access: Access,
  event: Pick<
    EventDetail,
    | "whoCanSee"
    | "calendarId"
    | "calendarWhoCanSee"
    | "organiserId"
    | "chairIds"
    | "signedUpIds"
  > &
    MaybeSuggested,
): boolean {
  if (event.suggestion) return canEditEvent(access, event);
  return (
    runsEvent(access, event) ||
    canEditEvent(access, event) ||
    ((canSeeCalendar(access, { audience: event.calendarWhoCanSee }) ||
      event.signedUpIds.includes(access.memberId)) &&
      reachesMember(access, event.whoCanSee))
  );
}

/**
 * Whether the member may sign up, ignoring when sign-ups open and lock.
 * Nobody signs up for a suggested event.
 */
export function mayJoinEvent(
  access: Access,
  event: Pick<
    EventDetail,
    | "whoCanSee"
    | "calendarId"
    | "calendarWhoCanSee"
    | "whoCanSignUp"
    | "organiserId"
    | "chairIds"
    | "signedUpIds"
  > &
    MaybeSuggested,
): boolean {
  if (event.suggestion || !canSeeEvent(access, event)) return false;
  if (event.whoCanSignUp === "everyone-who-can-see") return true;
  // The organiser and chairs run it, so they can always join it.
  return runsEvent(access, event) || reachesMember(access, event.whoCanSignUp);
}

/** Whether there's room for one more volunteer chair. */
export function hasRoomToVolunteer(
  event: Pick<EventDetail, "volunteerChairs" | "volunteerIds">,
): boolean {
  return (
    event.volunteerChairs !== null &&
    event.volunteerIds.length < event.volunteerChairs
  );
}

/**
 * The description with its uploaded images pointed at links that open them
 * for an hour. Only images uploaded for this event are shown.
 */
export async function descriptionForReading(
  db: Database,
  event: Pick<EventDetail, "id" | "descriptionHtml">,
): Promise<string> {
  const ids = richTextFileIds(event.descriptionHtml);
  if (!ids.length) return event.descriptionHtml;
  const files = await db
    .select({
      id: storedFiles.id,
      bucket: storedFiles.bucket,
      key: storedFiles.key,
    })
    .from(storedFiles)
    .where(
      and(
        inArray(storedFiles.id, ids),
        eq(storedFiles.kind, "description-image"),
        eq(storedFiles.belongsToId, event.id),
        isNull(storedFiles.deletedAt),
      ),
    );
  const links = new Map(
    await Promise.all(
      files.map(
        async (f) => [f.id, await signDownload(f.bucket, f.key)] as const,
      ),
    ),
  );
  return withImageLinks(event.descriptionHtml, links);
}

/** Each requirement's name, color and kind, for the event's credit labels and the form. */
export async function requirementsById(
  db: Database,
  ids: string[],
): Promise<
  Map<string, { id: string; name: string; color: RequirementColor; kind: Kind }>
> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({
      id: requirements.id,
      name: requirements.name,
      color: requirements.color,
      kind: requirements.kind,
    })
    .from(requirements)
    .where(inArray(requirements.id, ids));
  return new Map(
    rows.map((r) => [
      r.id,
      { ...r, color: r.color as RequirementColor, kind: r.kind as Kind },
    ]),
  );
}

/** "2027-03-02T14:00" in the chapter's time zone, as an instant. */
export function fromWallClock(wall: string, timeZone: string): Date {
  const [d, t] = wall.split("T");
  const [y, mo, da] = d!.split("-").map(Number);
  const [h, mi] = t!.split(":").map(Number);
  return new Date(new TZDate(y!, mo! - 1, da!, h!, mi!, 0, timeZone).getTime());
}

/**
 * The emails and phone numbers of these members that the viewer may see, for
 * copying everyone signed up. Each member's choice of who sees their phone
 * and email holds here as on Members.
 */
export async function signUpContacts(
  db: Database,
  access: Access,
  memberIds: string[],
): Promise<{ emails: string[]; phones: string[] }> {
  if (memberIds.length === 0) return { emails: [], phones: [] };
  const [rows, sees] = await allIn(db, [
    async () =>
      db
        .select({ id: members.id, email: members.email, phone: members.phone })
        .from(members)
        .where(inArray(members.id, memberIds)),
    async () =>
      profileViewer(db, access).then((viewer) => rosterVisibility(db, viewer)),
  ]);
  return {
    emails: rows.flatMap((r) =>
      r.email && sees("email", r.id) ? r.email : [],
    ),
    phones: rows.flatMap((r) =>
      r.phone?.trim() && sees("phone", r.id)
        ? formatPhone(r.phone.trim())
        : [],
    ),
  };
}
