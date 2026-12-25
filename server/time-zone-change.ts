import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { MovingTimes } from "../lib/time-zone-question.ts";
import { scheduleAttendanceNotices } from "./attendance-notices.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  announcements,
  blogPosts,
  events,
  subscribedCalendarEvents,
} from "./db/schema.ts";
import { moveDuesReminders } from "./dues-reminders.ts";
import { moveWeeklyEvents } from "./email/weekly-events.ts";
import { moveEventReminders } from "./event-reminders.ts";
import { notSuggested } from "./events.ts";
import { moveTaskReminders } from "./task-reminders.ts";
import { moveTermStarts } from "./term-start.ts";
import { allIn } from "./in-turn.ts";

// What a new chapter time zone does to what's saved. A timed event keeps the
// moment it starts, so its clock time moves, and an officer is asked first. So
// does a scheduled announcement or blog post.
// A whole day is kept as midnight in the chapter's zone, so it's put back at
// midnight in the new one to stay on its day. What goes at a time of day goes
// at that time in the new zone. Dates (terms, dues, tasks) are only dates.

/** What still to come would read another time in the new zone. */
export async function movingTimes(
  db: Database,
  from: string,
  to: string,
): Promise<MovingTimes> {
  const at = now();
  const reads = (time: Date, zone: string, pattern = "yyyy-MM-dd HH:mm") =>
    formatChapterTime(time, zone, pattern);
  // Two zones can read the same for part of the year.
  const moves = (time: Date | null) =>
    time !== null && time > at && reads(time, from) !== reads(time, to);
  const [coming, scheduled, posts] = await allIn(db, [
    async () =>
      db
        .select({ startsAt: events.startsAt })
        .from(events)
        .where(
          and(
            gt(events.startsAt, at),
            isNull(events.cancelledAt),
            eq(events.allDay, false),
            notSuggested,
          ),
        )
        .orderBy(asc(events.startsAt)),
    async () =>
      db
        .select({
          postAt: announcements.postAt,
          bannerFrom: announcements.bannerFrom,
          bannerUntil: announcements.bannerUntil,
          popupFrom: announcements.popupFrom,
          popupUntil: announcements.popupUntil,
        })
        .from(announcements)
        .where(
          or(
            gt(announcements.postAt, at),
            gt(announcements.bannerUntil, at),
            gt(announcements.popupUntil, at),
          ),
        ),
    // One waiting for approval keeps the time picked for it.
    async () =>
      db
        .select({ publishAt: blogPosts.publishAt })
        .from(blogPosts)
        .where(
          and(
            inArray(blogPosts.state, ["scheduled", "submitted"]),
            gt(blogPosts.publishAt, at),
          ),
        ),
  ]);
  const moving = coming.filter((e) => moves(e.startsAt));
  const first = moving[0]?.startsAt;
  const day = (zone: string) => reads(first!, zone, "yyyy-MM-dd");
  return {
    events: moving.length,
    next: first
      ? {
          from: reads(first, from, "h:mm a"),
          to: reads(first, to, "h:mm a"),
          day:
            day(from) === day(to)
              ? null
              : day(to) > day(from)
                ? "after"
                : "before",
        }
      : null,
    announcements: scheduled.some((a) => Object.values(a).some(moves)),
    blogPosts: posts.some((p) => moves(p.publishAt)),
  };
}

/**
 * Call it once the new zone is saved, in the same transaction. Nothing here
 * waits for QStash: the daily sweep's move, queued with it, hands over the
 * reminders due soon once it's committed.
 */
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
    null,
  );
  await moveEventReminders(tx);
  await moveTaskReminders(tx);
  await moveDuesReminders(tx);
  await moveWeeklyEvents(tx);
  await moveTermStarts(tx);
}
