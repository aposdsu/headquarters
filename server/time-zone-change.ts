import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { scheduleAttendanceNotices } from "./attendance-notices.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { events, subscribedCalendarEvents } from "./db/schema.ts";
import { moveDuesReminders } from "./dues-reminders.ts";
import { moveWeeklyEvents } from "./email/weekly-events.ts";
import { moveEventReminders } from "./event-reminders.ts";
import { notSuggested } from "./events.ts";
import { moveTaskReminders } from "./task-reminders.ts";
import { moveTermStarts } from "./term-start.ts";

// What a new chapter time zone does to what's saved. A timed event keeps the
// moment it starts, so its clock time moves, and an officer is asked first.
// A whole day is kept as midnight in the chapter's zone, so it's put back at
// midnight in the new one to stay on its day. What goes at a time of day goes
// at that time in the new zone. Dates (terms, dues, tasks) are only dates.

export type MovingEvents = {
  /** The events still to come whose clock time moves. */
  events: number;
  /**
   * The first one's time in each zone, and the day it lands on when that's
   * another one. Null with none.
   */
  next: { from: string; to: string; day: "after" | "before" | null } | null;
};

export async function movingEvents(
  db: Database,
  from: string,
  to: string,
): Promise<MovingEvents> {
  const coming = await db
    .select({ startsAt: events.startsAt })
    .from(events)
    .where(
      and(
        gt(events.startsAt, now()),
        isNull(events.cancelledAt),
        eq(events.allDay, false),
        notSuggested,
      ),
    )
    .orderBy(asc(events.startsAt));
  const reads = (at: Date, zone: string, pattern: string) =>
    formatChapterTime(at, zone, pattern);
  // Two zones can read the same for part of the year.
  const moving = coming.filter(
    ({ startsAt }) =>
      reads(startsAt, from, "yyyy-MM-dd HH:mm") !==
      reads(startsAt, to, "yyyy-MM-dd HH:mm"),
  );
  const first = moving[0]?.startsAt;
  if (!first) return { events: 0, next: null };
  const [was, will] = [from, to].map((z) => reads(first, z, "yyyy-MM-dd"));
  return {
    events: moving.length,
    next: {
      from: reads(first, from, "h:mm a"),
      to: reads(first, to, "h:mm a"),
      day: was === will ? null : will > was ? "after" : "before",
    },
  };
}

/** Call it once the new zone is saved, in the same transaction. */
export async function followTimeZone(tx: Database, from: string, to: string) {
  if (from === to) return;
  const wholeDays = await tx
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.allDay, true), gt(events.endsAt, now())));
  for (const table of [events, subscribedCalendarEvents]) {
    const midnight = (at: typeof table.startsAt | typeof table.endsAt) =>
      sql`(${at} at time zone ${from}) at time zone ${to}`;
    await tx
      .update(table)
      .set({
        startsAt: midnight(table.startsAt),
        endsAt: midnight(table.endsAt),
      })
      .where(eq(table.allDay, true));
  }
  // Their end moved, and with it the notice that goes out then.
  await scheduleAttendanceNotices(
    tx,
    wholeDays.map((e) => e.id),
  );
  await moveEventReminders(tx);
  await moveTaskReminders(tx);
  await moveDuesReminders(tx);
  await moveWeeklyEvents(tx);
  await moveTermStarts(tx);
}
