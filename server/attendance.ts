import { and, asc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { audienceReader, type AudienceRow } from "./audience.ts";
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
import { countsTowardProgress } from "./events.ts";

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
  excused: number;
  /** Left events they're signed up for that aren't over. */
  signedUp: number;
};

export const NO_EVENTS: Readonly<Tally> = {
  attended: 0,
  total: 0,
  done: 0,
  left: 0,
  excused: 0,
  signedUp: 0,
};

/**
 * Where an attendance target stands: the events needed over the whole term
 * (part of an event rounds up), and whether what's still needed is more than
 * half of those left, or more than all of them.
 */
export function against(percent: number, t: Tally) {
  // Never -0, which a required 0 would otherwise round to.
  const needed = Math.max(0, Math.ceil((t.total * percent) / 100 - 1e-9));
  const still = Math.max(0, needed - t.attended);
  return {
    needed,
    behind: still * 2 > t.left,
    cantMeet: still > t.left,
  };
}

/**
 * Each member's tally for a requirement's events starting in a term's window,
 * in a fixed number of queries however many members.
 */
export async function tallies(
  db: Database,
  requirementId: string,
  window: { termId: string; start: Date; end: Date },
  memberIds: readonly string[],
): Promise<Map<string, Tally>> {
  const result = new Map(memberIds.map((id) => [id, { ...NO_EVENTS }]));
  const list = await db
    .select({
      id: events.id,
      endsAt: events.endsAt,
      approvedAt: events.closeApprovedAt,
      whoCanSee: events.whoCanSee,
      whoCanSignUp: events.whoCanSignUp,
      organiserId: events.organiserMemberId,
      calendarId: events.calendarId,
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
        eq(eventCredits.requirementId, requirementId),
        countsTowardProgress,
        gte(events.startsAt, window.start),
        lt(events.startsAt, window.end),
      ),
    )
    .orderBy(asc(events.startsAt));
  if (list.length === 0 || memberIds.length === 0) return result;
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
  const [main] = await db
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.requirementId, requirementId));
  const calendarIds = [
    ...new Set(list.flatMap((e) => e.calendarId ?? main?.id ?? [])),
  ];
  const audiences = calendarIds.length
    ? await db
        .select()
        .from(calendarAudiences)
        .where(inArray(calendarAudiences.calendarId, calendarIds))
    : [];
  const reached = await audienceReader(db, window.termId);
  const pairs = (rows: { eventId: string; memberId: string }[]) =>
    new Set(rows.map((r) => `${r.eventId}:${r.memberId}`));
  const chairing = pairs(chairs);
  const signed = pairs(signUps);
  const decided = new Map(
    decisions.map((d) => [`${d.eventId}:${d.memberId}`, d.decision]),
  );
  const onCalendar = new Map<string, Set<string>>();
  for (const id of calendarIds) {
    const rows: AudienceRow[] = audiences.filter((a) => a.calendarId === id);
    // A calendar with no audience rows is everyone's.
    onCalendar.set(id, new Set(reached(rows.length ? rows : "everyone")));
  }
  const at = now();

  for (const e of list) {
    const calendarId = e.calendarId ?? main?.id;
    const seers = new Set(reached(e.whoCanSee ?? "everyone"));
    // No restriction of its own: everyone who can see it may sign up.
    const joiners = e.whoCanSignUp && new Set(reached(e.whoCanSignUp));
    for (const [memberId, t] of result) {
      const key = `${e.id}:${memberId}`;
      const decision = decided.get(key);
      // Those who run it can always join it, and someone signed up, or
      // approved as attending, was let in.
      const allowed =
        chairing.has(key) ||
        e.organiserId === memberId ||
        signed.has(key) ||
        decision === "approved" ||
        ((!calendarId || onCalendar.get(calendarId)!.has(memberId)) &&
          seers.has(memberId) &&
          (!joiners || joiners.has(memberId)));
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
        if (e.endsAt > at && signed.has(key)) t.signedUp++;
      }
    }
  }
  return result;
}
