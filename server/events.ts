import { TZDate } from "@date-fns/tz";
import { and, asc, count, eq, inArray, isNull, max } from "drizzle-orm";
import { type Reach } from "../lib/audience.ts";
import {
  checkInClosesAt,
  checkInOpensAt,
  type CheckInCloses,
  type CheckInOpens,
} from "../lib/check-in-times.ts";
import { linkKind, type LinkKind } from "../lib/locations.ts";
import type { Repeat } from "../lib/repeat.ts";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import { richTextFileIds, withImageLinks } from "../lib/rich-text.ts";
import type { Database } from "./db/index.ts";
import {
  calendars,
  eventAttendance,
  eventChairs,
  eventCredits,
  events,
  eventSeries,
  eventSignUps,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  requirements,
  storedFiles,
  type EventAudience,
} from "./db/schema.ts";
import { rosterVisibility } from "./members/roster.ts";
import { can, type Access } from "./permissions/check.ts";
import { profileViewer } from "./profile-fields.ts";
import type { Kind } from "./requirements.ts";
import { signDownload } from "./storage/client.ts";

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

/** What one member sent: a summary, or the two times. */
export type SentAttendance = {
  memberId: string;
  summary: string | null;
  arrived: string | null;
  left: string | null;
};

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
  whoCanSee: "everyone" | EventAudience;
  whoCanSignUp: "everyone-who-can-see" | EventAudience;
  organiserId: string | null;
  chairIds: string[];
  /** The chairs who volunteered, among chairIds. */
  volunteerIds: string[];
  /** Everyone who has signed up and not cancelled. */
  signedUpIds: string[];
  /** Everyone who ever signed up, cancelled included, in the order they did. */
  signUps: SignUp[];
  /** Spots in use against the attendance limit: members signed up, and guests. */
  spotsTaken: number;
  /** Room for this many volunteer chairs; null when members can't volunteer. */
  volunteerChairs: number | null;
  attendanceLimit: number | null;
  signUpsOpenAt: Date | null;
  signUpsLockAt: Date | null;
  checkInOpens: CheckInOpens;
  checkInCloses: CheckInCloses;
  checkInOpensAt: Date;
  checkInClosesAt: Date;
  closedAt: Date | null;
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
  attendCredit: CreditRow[];
  runCredit: CreditRow[];
  driverCredit: CreditRow[];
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
    whoCanSee: event.whoCanSee ?? "everyone",
    whoCanSignUp: event.whoCanSignUp ?? "everyone-who-can-see",
    organiserId: event.organiserMemberId,
    chairIds: chairs.map((c) => c.memberId),
    volunteerIds: chairs.filter((c) => c.volunteered).map((c) => c.memberId),
    signedUpIds,
    // Guests join this count once they can be added.
    spotsTaken: countSpots(signedUpIds.length, []),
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
    checkInOpens: event.checkInOpens as CheckInOpens,
    checkInCloses: event.checkInCloses as CheckInCloses,
    checkInOpensAt: checkInOpensAt(
      { starts: event.startsAt, ends: event.endsAt },
      event.checkInOpens as CheckInOpens,
    ),
    checkInClosesAt: checkInClosesAt(
      { starts: event.startsAt, ends: event.endsAt },
      event.checkInCloses as CheckInCloses,
    ),
    closedAt: event.closedAt,
    attendance,
    locations: event.locations.map((l) => ({
      text: l.text,
      note: l.note,
      label: linkKind(l.text),
    })),
    descriptionHtml: event.description,
    mainRequirementId,
    calendarId: event.calendarId ?? mainCalendar?.id ?? null,
    attendCredit,
    runCredit: rows("running"),
    driverCredit: rows("driving"),
  };
}

/** Put in the `where` of anything that adds up events: a cancelled one never counts. */
export const countsTowardProgress = isNull(events.cancelledAt);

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

/** The organiser, the event's chairs and anyone who can create events may edit it. */
export function canEditEvent(
  access: Access,
  event: Pick<EventDetail, "organiserId" | "chairIds">,
): boolean {
  return (
    event.organiserId === access.memberId ||
    event.chairIds.includes(access.memberId) ||
    can(access, "create-events")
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

/** Whether the attendance limit is reached. With no limit, never. */
export function isFull(
  event: Pick<EventDetail, "attendanceLimit" | "spotsTaken">,
): boolean {
  return (
    event.attendanceLimit !== null && event.spotsTaken >= event.attendanceLimit
  );
}

/** Whether a member's account type, a group or a position this term is in the audience. */
export function inAudience(access: Access, audience: EventAudience): boolean {
  return (
    (!!access.accountTypeId &&
      audience.accountTypeIds.includes(access.accountTypeId)) ||
    access.groupIds.some((id) => audience.groupIds.includes(id)) ||
    access.positionIds.some((id) => audience.positionIds.includes(id))
  );
}

/**
 * Whether the member may see the event at all. Those who run it, and anyone
 * who can create events, always can.
 */
export function canSeeEvent(
  access: Access,
  event: Pick<EventDetail, "whoCanSee" | "organiserId" | "chairIds">,
): boolean {
  return (
    event.whoCanSee === "everyone" ||
    canEditEvent(access, event) ||
    inAudience(access, event.whoCanSee)
  );
}

/** Whether the member may sign up, ignoring when sign-ups open and lock. */
export function mayJoinEvent(
  access: Access,
  event: Pick<
    EventDetail,
    "whoCanSee" | "whoCanSignUp" | "organiserId" | "chairIds"
  >,
): boolean {
  if (!canSeeEvent(access, event)) return false;
  if (event.whoCanSignUp === "everyone-who-can-see") return true;
  // The organiser and chairs run it, so they can always join it.
  return (
    event.organiserId === access.memberId ||
    event.chairIds.includes(access.memberId) ||
    inAudience(access, event.whoCanSignUp)
  );
}

/**
 * Who each account type, group and position reaches today: a member's own
 * account type this term, and the positions (and their groups) they hold
 * this term.
 */
export async function audienceReach(
  db: Database,
  termId: string | null,
): Promise<Reach> {
  const reach: Reach = { members: new Map(), groupOf: new Map() };
  const add = (key: string, memberId: string) =>
    reach.members.set(key, (reach.members.get(key) ?? new Set()).add(memberId));
  // One after another: inside a transaction they share one connection.
  const typed = termId
    ? await db
        .select({
          memberId: memberAccountTypes.memberId,
          accountTypeId: memberAccountTypes.accountTypeId,
        })
        .from(memberAccountTypes)
        .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
        .where(
          and(eq(memberAccountTypes.termId, termId), isNull(members.removedAt)),
        )
    : [];
  const held = termId
    ? await db
        .select({
          memberId: positionHolders.memberId,
          positionId: positionHolders.positionId,
        })
        .from(positionHolders)
        .innerJoin(members, eq(members.id, positionHolders.memberId))
        .where(
          and(eq(positionHolders.termId, termId), isNull(members.removedAt)),
        )
    : [];
  const all = await db
    .select({ id: positions.id, groupId: positions.groupId })
    .from(positions)
    .where(isNull(positions.deletedAt));
  for (const p of all) reach.groupOf.set(p.id, p.groupId);
  for (const t of typed) add(`account-type:${t.accountTypeId}`, t.memberId);
  for (const h of held) {
    const group = reach.groupOf.get(h.positionId);
    if (!group) continue;
    add(`position:${h.positionId}`, h.memberId);
    add(`group:${group}`, h.memberId);
  }
  return reach;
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
  const [rows, sees] = await Promise.all([
    db
      .select({ id: members.id, email: members.email, phone: members.phone })
      .from(members)
      .where(inArray(members.id, memberIds)),
    profileViewer(db, access).then((viewer) => rosterVisibility(db, viewer)),
  ]);
  return {
    emails: rows.flatMap((r) =>
      r.email && sees("email", r.id) ? r.email : [],
    ),
    phones: rows.flatMap((r) =>
      r.phone?.trim() && sees("phone", r.id) ? r.phone.trim() : [],
    ),
  };
}
