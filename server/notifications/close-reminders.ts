import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { daysBetween } from "../../lib/repeat.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import { eventChairs, events } from "../db/schema.ts";
import { countsTowardProgress } from "../events.ts";
import { isOn } from "../features/check.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import { deliverSoon, queuedWorkIn } from "../jobs/outbox.ts";
import { loadAccess } from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";
import { sendNotification } from "./send.ts";

// Reminding whoever can close an event that it's still open: the day after it
// ends, then again on day 5. The daily sweep works out which are due from the
// events themselves, so a moved, closed or cancelled event needs nothing done.

const SECOND_DAY = 5;
// How many days late a reminder may still go, if a sweep was missed.
const LATE = 3;

/** Which reminder is due this many days after the event, if either. */
function reminderDue(days: number): 1 | 5 | null {
  if (days >= SECOND_DAY) return days < SECOND_DAY + LATE ? SECOND_DAY : null;
  return days >= 1 && days <= 1 + LATE ? 1 : null;
}

export function createCloseReminderTask(): DailyTask {
  return async ({ db }) => {
    const { timeZone } = await getChapterSettings(db);
    const today = chapterToday(timeZone);
    const oldest = new Date(
      now().getTime() - (SECOND_DAY + LATE + 1) * 24 * 60 * 60 * 1000,
    );
    const open = await db
      .select({
        id: events.id,
        title: events.title,
        endsAt: events.endsAt,
        organiserId: events.organiserMemberId,
      })
      .from(events)
      .where(
        and(
          isNull(events.closedAt),
          countsTowardProgress,
          lt(events.endsAt, now()),
          gt(events.endsAt, oldest),
        ),
      );
    let queued = false;
    for (const event of open) {
      // An end at midnight belongs to the day before.
      const endedOn = formatChapterTime(
        new Date(event.endsAt.getTime() - 1),
        timeZone,
        "yyyy-MM-dd",
      );
      const due = reminderDue(daysBetween(endedOn, today));
      if (!due) continue;
      await db.transaction(async (tx) => {
        const closers = new Set(await holdersOf(tx, "close-events"));
        if (event.organiserId) closers.add(event.organiserId);
        const chairs = await tx
          .select({ memberId: eventChairs.memberId })
          .from(eventChairs)
          .where(eq(eventChairs.eventId, event.id));
        for (const chair of chairs) closers.add(chair.memberId);
        for (const memberId of closers) {
          const access = await loadAccess(tx, memberId);
          if (!(await isOn(tx, "events", access))) continue;
          await sendNotification(tx, {
            // The end is in the key, so a moved event is reminded about afresh.
            key: `event-to-close:${event.id}:${event.endsAt.toISOString()}:${due}:${memberId}`,
            memberId,
            category: "events",
            kind: "event-to-close",
            icon: "inbox",
            text: [
              { text: event.title, bold: true },
              { text: " is waiting for you to close it." },
            ],
            href: `/events/${event.id}/close`,
            email: { subject: `Close ${event.title}` },
          });
        }
        queued ||= queuedWorkIn(tx);
      });
    }
    if (queued) await deliverSoon();
  };
}
