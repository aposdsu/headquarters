import { and, asc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { AudienceRow } from "./audience.ts";
import { chapterDayStart } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  calendarAudiences,
  calendars,
  eventAttendanceDecisions,
  eventChairs,
  eventCredits,
  events,
  eventSignUps,
} from "./db/schema.ts";
import { countsTowardProgress, mayJoinEvent } from "./events.ts";
import { loadTermAccess } from "./permissions/check.ts";

// Attendance at a percentage requirement's events: the ones whose main credit
// is the requirement and the member could sign up for. An event is done once
// its close is approved, and only then do its decisions count; every other one
// is still left.

export type Tally = {
  /** Done events the member's attendance was approved for. */
  attended: number;
  /** Every counted event, done or not, without excused ones. */
  total: number;
  /** Counted events that are done. */
  done: number;
  /** Counted events that aren't done. */
  left: number;
  /** Left events that aren't over. */
  toCome: number;
  excused: number;
  /** Left events they're signed up for that aren't over. */
  signedUp: number;
  /**
   * Left events that are over and not counted yet: ones they were signed up
   * for, and closed ones where the closer approved them.
   */
  waiting: number;
};

export const NO_EVENTS: Readonly<Tally> = {
  attended: 0,
  total: 0,
  done: 0,
  left: 0,
  toCome: 0,
  excused: 0,
  signedUp: 0,
  waiting: 0,
};

/**
 * Where an attendance target stands: the events needed of all that count this
 * term (part of an event rounds up), whether less than the required percentage of
 * those done so far was attended, and whether more are needed than are left.
 * Nobody is behind before any is done.
 */
export function against(
  percent: number,
  t: Pick<Tally, "total" | "attended" | "left">,
) {
  // Never -0, which a required 0 would otherwise round to.
  const needed = Math.max(0, Math.ceil((t.total * percent) / 100 - 1e-9));
  const done = t.total - t.left;
  return {
    needed,
    // Whole numbers on both sides, so exactly the percentage is never behind.
    behind: t.attended * 100 < percent * done,
    cantMeet: needed - t.attended > t.left,
  };
}

/** A term and the times its events start between, as tallies counts them. */
export type TermWindow = { termId: string; start: Date; end: Date };

/**
 * When a term's events count toward a percentage, for and against: from the
 * day its requirements start to its last. Null while nobody has chosen the
 * day, when none do.
 */
export const countedWindow = (
  term: { id: string; endsOn: string; requirementsStartOn: string | null },
  timeZone: string,
): TermWindow | null =>
  term.requirementsStartOn === null
    ? null
    : {
        termId: term.id,
        start: chapterDayStart(term.requirementsStartOn, timeZone),
        end: chapterDayStart(term.endsOn, timeZone, 1),
      };

/**
 * Each member's tally for each requirement's events starting in each term's
 * window, as a lookup by requirement and term, in a fixed number of queries
 * however many requirements, terms and members. An event counts for a member
 * who could join it (the event page's rule, with what they held that term),
 * and for anyone signed up or approved as attending, who was let in.
 */
export async function tallies(
  db: Database,
  requirementIds: readonly string[],
  windows: readonly TermWindow[],
  memberIds: readonly string[],
): Promise<(requirementId: string, termId: string) => Map<string, Tally>> {
  const found = new Map<string, Map<string, Tally>>();
  const lookup = (requirementId: string, termId: string) =>
    found.get(`${requirementId}:${termId}`) ??
    new Map(memberIds.map((id) => [id, { ...NO_EVENTS }]));
  if (!requirementIds.length || !windows.length || !memberIds.length) {
    return lookup;
  }
  const from = new Date(Math.min(...windows.map((w) => w.start.getTime())));
  const until = new Date(Math.max(...windows.map((w) => w.end.getTime())));
  const list = await db
    .select({
      id: events.id,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      closedAt: events.closedAt,
      approvedAt: events.closeApprovedAt,
      whoCanSee: events.whoCanSee,
      whoCanSignUp: events.whoCanSignUp,
      organiserId: events.organiserMemberId,
      calendarId: events.calendarId,
      requirementId: eventCredits.requirementId,
    })
    .from(events)
    .innerJoin(
      eventCredits,
      and(
        eq(eventCredits.eventId, events.id),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    )
    .where(
      and(
        inArray(eventCredits.requirementId, [...requirementIds]),
        countsTowardProgress,
        gte(events.startsAt, from),
        lt(events.startsAt, until),
      ),
    )
    .orderBy(asc(events.startsAt));
  if (list.length === 0) return lookup;
  const ids = list.map((e) => e.id);
  // One after another: inside a transaction they share one connection.
  const chairs = await db
    .select({ eventId: eventChairs.eventId, memberId: eventChairs.memberId })
    .from(eventChairs)
    .where(inArray(eventChairs.eventId, ids));
  const signUps = await db
    .select({
      eventId: eventSignUps.eventId,
      memberId: eventSignUps.memberId,
    })
    .from(eventSignUps)
    .where(
      and(inArray(eventSignUps.eventId, ids), isNull(eventSignUps.cancelledAt)),
    );
  const decisions = await db
    .select({
      eventId: eventAttendanceDecisions.eventId,
      memberId: eventAttendanceDecisions.memberId,
      decision: eventAttendanceDecisions.decision,
    })
    .from(eventAttendanceDecisions)
    .where(inArray(eventAttendanceDecisions.eventId, ids));
  // An event with no calendar of its own is on its main requirement's.
  const mains = await db
    .select({ id: calendars.id, requirementId: calendars.requirementId })
    .from(calendars)
    .where(inArray(calendars.requirementId, [...requirementIds]));
  const mainOf = new Map(mains.map((c) => [c.requirementId, c.id]));
  const calendarOf = (e: (typeof list)[number]) =>
    e.calendarId ?? mainOf.get(e.requirementId) ?? null;
  const calendarIds = [...new Set(list.flatMap((e) => calendarOf(e) ?? []))];
  const audiences = calendarIds.length
    ? await db
        .select({
          calendarId: calendarAudiences.calendarId,
          accountTypeId: calendarAudiences.accountTypeId,
          groupId: calendarAudiences.groupId,
          positionId: calendarAudiences.positionId,
          memberId: calendarAudiences.memberId,
        })
        .from(calendarAudiences)
        .where(inArray(calendarAudiences.calendarId, calendarIds))
    : [];
  const termOf = (e: (typeof list)[number]) =>
    windows.filter((w) => e.startsAt >= w.start && e.startsAt < w.end);
  const accessIn = await loadTermAccess(
    db,
    [...new Set(list.flatMap((e) => termOf(e).map((w) => w.termId)))],
    memberIds,
  );

  const byEvent = <T extends { eventId: string; memberId: string }>(
    rows: T[],
  ) => {
    const map = new Map<string, string[]>();
    for (const r of rows) {
      map.set(r.eventId, [...(map.get(r.eventId) ?? []), r.memberId]);
    }
    return map;
  };
  const chairsOf = byEvent(chairs);
  const signedUpOf = byEvent(signUps);
  const decided = new Map(
    decisions.map((d) => [`${d.eventId}:${d.memberId}`, d.decision]),
  );
  const calendarAudience = new Map<string, AudienceRow[]>();
  for (const { calendarId, ...row } of audiences) {
    calendarAudience.set(calendarId, [
      ...(calendarAudience.get(calendarId) ?? []),
      row,
    ]);
  }
  const at = now();

  for (const e of list) {
    const calendarId = calendarOf(e);
    const signedUpIds = signedUpOf.get(e.id) ?? [];
    const shape: Parameters<typeof mayJoinEvent>[1] = {
      whoCanSee: e.whoCanSee ?? "everyone",
      whoCanSignUp: e.whoCanSignUp ?? "everyone-who-can-see",
      calendarId,
      // A calendar with no audience rows is everyone's.
      calendarWhoCanSee:
        (calendarId && calendarAudience.get(calendarId)) || "everyone",
      organiserId: e.organiserId,
      chairIds: chairsOf.get(e.id) ?? [],
      signedUpIds,
      // The query leaves suggested events out.
      suggestion: null,
    };
    for (const w of termOf(e)) {
      const key = `${e.requirementId}:${w.termId}`;
      let counts = found.get(key);
      if (!counts) {
        counts = new Map(memberIds.map((id) => [id, { ...NO_EVENTS }]));
        found.set(key, counts);
      }
      for (const [memberId, t] of counts) {
        const decision = decided.get(`${e.id}:${memberId}`);
        const signed = signedUpIds.includes(memberId);
        const allowed =
          signed ||
          decision === "approved" ||
          mayJoinEvent(accessIn(w.termId, memberId), shape);
        if (!allowed) continue;
        const done = e.approvedAt !== null;
        if (done && decision === "excused") {
          t.excused++;
          continue;
        }
        t.total++;
        if (done) {
          t.done++;
          if (decision === "approved") t.attended++;
        } else {
          t.left++;
          if (e.endsAt > at) t.toCome++;
          // Closed and waiting for its approval, only the approved will count.
          if (e.closedAt ? decision === "approved" : signed && e.endsAt <= at) {
            t.waiting++;
          } else if (signed && e.endsAt > at) t.signedUp++;
        }
      }
    }
  }
  return lookup;
}
