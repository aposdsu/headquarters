import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, formatChapterTime } from "./chapter-time.ts";
import { canCloseEvent } from "./closing.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendance,
  eventAttendanceDecisions,
  eventChairs,
  eventCheckIns,
  events,
  eventSignUps,
  terms,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { countsTowardProgress } from "./events.ts";
import { loadMemberNames } from "./members/name.ts";
import { can } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";

// The tasks HQ adds for events: "Submit attendance for" one the member was on
// the list of and didn't check in to, and "Close" one that's waiting to be
// closed. Someone who can close an event records their own attendance while
// closing it, so they never get the first for it. Both are worked out from the event when read, so they tick
// themselves off however the thing gets done.

export type EventTask = {
  id: string;
  title: string;
  /** The event's last day, "yyyy-mm-dd", which the list sorts by. */
  day: string;
  /** The event, or its Close page. */
  href: string;
  what: "attendance" | "close";
  doneAt: Date | null;
  /** Who did it when someone else did; null when the member did it. */
  doneBy: string | null;
  /** A close task whose close someone else then approves. */
  thenApproved: boolean;
};

type Found = Omit<EventTask, "doneBy"> & { doneById: string | null };

/**
 * A member's event tasks: the ones still to do, and the ones done during the
 * term given.
 */
export async function listEventTasks(
  db: Database,
  memberId: string,
  termId: string,
): Promise<EventTask[]> {
  const access = await loadAccessForRender(db, memberId);
  if (!(await isOn(db, "events", access))) return [];
  const { timeZone, closeTaskTo, closeNeedsApproval } =
    await getChapterSettings(db);
  const [term] = await db.select().from(terms).where(eq(terms.id, termId));
  if (!term) return [];
  const at = now();
  const dayOf = (moment: Date) =>
    formatChapterTime(moment, timeZone, "yyyy-MM-dd");
  // An event that ends at midnight ended the day before.
  const lastDay = (ends: Date) => dayOf(new Date(ends.getTime() - 1));
  const startOfToday = chapterDayStart(dayOf(at), timeZone);

  const attending = await db
    .select({
      id: events.id,
      title: events.title,
      organiserId: events.organiserMemberId,
      endsAt: events.endsAt,
      closedAt: events.closedAt,
      sentAt: eventAttendance.updatedAt,
      decidedAt: eventAttendanceDecisions.decidedAt,
      decidedById: eventAttendanceDecisions.decidedByMemberId,
    })
    .from(eventSignUps)
    .innerJoin(events, eq(events.id, eventSignUps.eventId))
    .leftJoin(
      eventCheckIns,
      and(
        eq(eventCheckIns.eventId, events.id),
        eq(eventCheckIns.memberId, memberId),
      ),
    )
    .leftJoin(
      eventAttendance,
      and(
        eq(eventAttendance.eventId, events.id),
        eq(eventAttendance.memberId, memberId),
      ),
    )
    .leftJoin(
      eventAttendanceDecisions,
      and(
        eq(eventAttendanceDecisions.eventId, events.id),
        eq(eventAttendanceDecisions.memberId, memberId),
      ),
    )
    .where(
      and(
        eq(eventSignUps.memberId, memberId),
        isNull(eventSignUps.cancelledAt),
        countsTowardProgress,
        isNull(eventCheckIns.memberId),
        lte(events.endsAt, at),
      ),
    );

  const chaired = new Set(
    (
      await db
        .select({ id: eventChairs.eventId })
        .from(eventChairs)
        .where(eq(eventChairs.memberId, memberId))
    ).map((c) => c.id),
  );
  const mine = or(
    eq(events.organiserMemberId, memberId),
    inArray(
      events.id,
      db
        .select({ id: eventChairs.eventId })
        .from(eventChairs)
        .where(eq(eventChairs.memberId, memberId)),
    ),
  );
  const everyEvent =
    closeTaskTo === "everyone-who-can-close" && can(access, "close-events");
  const closing = await db
    .select({
      id: events.id,
      title: events.title,
      endsAt: events.endsAt,
      closedAt: events.closedAt,
      closedById: events.closedByMemberId,
    })
    .from(events)
    .where(
      and(
        countsTowardProgress,
        lte(events.endsAt, startOfToday),
        // Only ones still open, or closed since the term began.
        or(
          isNull(events.closedAt),
          gte(events.closedAt, chapterDayStart(term.startsOn, timeZone)),
        ),
        everyEvent ? undefined : mine,
      ),
    );

  const found: Found[] = [];
  for (const e of attending) {
    const chairIds = chaired.has(e.id) ? [memberId] : [];
    if (canCloseEvent(access, { organiserId: e.organiserId, chairIds })) {
      continue;
    }
    const doneAt = e.sentAt ?? e.decidedAt;
    // Closed without the member saying anything: there's nothing left to do.
    if (!doneAt && e.closedAt) continue;
    found.push({
      id: `attendance:${e.id}`,
      title: `Submit attendance for ${e.title}`,
      day: lastDay(e.endsAt),
      href: `/events/${e.id}`,
      what: "attendance",
      doneAt,
      doneById: e.sentAt ? memberId : e.decidedById,
      thenApproved: false,
    });
  }
  for (const e of closing) {
    // Closed the same day it ended: the task never showed.
    if (e.closedAt && dayOf(e.closedAt) <= lastDay(e.endsAt)) continue;
    found.push({
      id: `close:${e.id}`,
      title: `Close ${e.title}`,
      day: lastDay(e.endsAt),
      href: `/events/${e.id}/close`,
      what: "close",
      doneAt: e.closedAt,
      doneById: e.closedById,
      thenApproved: closeNeedsApproval,
    });
  }

  const listed = found.filter((t) => {
    if (!t.doneAt) return true;
    const day = dayOf(t.doneAt);
    return day >= term.startsOn && day <= term.endsOn;
  });
  const others = listed.flatMap((t) =>
    t.doneAt && t.doneById && t.doneById !== memberId ? [t.doneById] : [],
  );
  const names = await loadMemberNames(db, others);
  return listed.map(({ doneById, ...task }) => ({
    ...task,
    doneBy: doneById ? (names.get(doneById)?.name ?? null) : null,
  }));
}
