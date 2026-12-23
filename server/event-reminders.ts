import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { isEventReminder, reminderTime } from "../lib/event-reminder.ts";
import { linkKind } from "../lib/locations.ts";
import { daysBetween } from "../lib/repeat.ts";
import { dayDate } from "../lib/term-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { eventSignUps, events, members } from "./db/schema.ts";
import { notSuggested } from "./events.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { timeJob } from "./jobs/schedule.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { withNotificationsOn } from "./notifications/switch.ts";

// The reminder before an event: one job per event, at the time its reminder
// says, which tells everyone signed up then.

const EVENT_REMINDER_KIND = "event-reminder";
const SUBJECT_MAX = 200;
const HOUR = 60 * 60 * 1000;
const QUARTER_HOUR = HOUR / 4;

const payload = z.object({ eventId: z.uuid() });

const jobKey = (eventId: string) => `${EVENT_REMINDER_KIND}:${eventId}`;

/**
 * Makes, moves or removes each event's reminder job from what it has saved.
 * Call it inside the action that saves the events. A reminder whose time has
 * passed gets no job, so nothing goes late, and "none" has none. A suggested
 * event gets its job when it's approved.
 */
export async function timeEventReminders(
  tx: Database,
  eventIds: string[],
): Promise<void> {
  if (eventIds.length === 0) return;
  const { timeZone } = await getChapterSettings(tx);
  const rows = await tx
    .select({
      id: events.id,
      startsAt: events.startsAt,
      createdAt: events.createdAt,
      reminder: events.reminder,
    })
    .from(events)
    .where(and(inArray(events.id, eventIds), notSuggested));
  for (const row of rows) {
    await timeJob(tx, getQStash(), {
      key: jobKey(row.id),
      kind: EVENT_REMINDER_KIND,
      payload: { eventId: row.id },
      timing: "reminder",
      due: isEventReminder(row.reminder)
        ? reminderTime(
            row.reminder,
            { starts: row.startsAt, madeAt: row.createdAt },
            timeZone,
          )
        : null,
    });
  }
}

/** The handler for "event-reminder" jobs. */
export function eventReminderHandlers(): Handlers {
  return {
    [EVENT_REMINDER_KIND]: async ({ payload: raw, db }) => {
      const { eventId } = payload.parse(raw);
      const queued = await db.transaction(async (tx) => {
        const [event] = await tx
          .select()
          .from(events)
          .where(eq(events.id, eventId));
        // Cancelled, deleted or started since, or changed to no reminder:
        // nothing to say.
        if (
          !event ||
          event.cancelledAt ||
          // Delivered so late that the event has started.
          event.startsAt <= now() ||
          !isEventReminder(event.reminder) ||
          event.reminder === "none"
        ) {
          return false;
        }
        const signedUp = await tx
          .select({ id: members.id })
          .from(eventSignUps)
          .innerJoin(members, eq(members.id, eventSignUps.memberId))
          .where(
            and(
              eq(eventSignUps.eventId, eventId),
              isNull(eventSignUps.cancelledAt),
              isNull(members.removedAt),
            ),
          );
        const memberIds = await withNotificationsOn(
          tx,
          signedUp.map((m) => m.id),
        );
        if (memberIds.length === 0) return false;

        const { timeZone } = await getChapterSettings(tx);
        const wording = reminderWording(event, timeZone);
        await sendNotificationToMembers(tx, memberIds, {
          key: jobKey(eventId),
          category: "events",
          kind: "event-reminder",
          icon: "bell",
          text: wording.text,
          href: `/events/${eventId}`,
          email: { subject: wording.subject, details: wording.details },
        });
        return queuedWorkIn(tx);
      });
      if (queued) await deliverSoon();
    },
  };
}

type EventRow = typeof events.$inferSelect;

/**
 * What the reminder says: the sentence, its email's subject, and the email's
 * lines of small type. It counts from now rather than from when it was due,
 * since a job can be delivered late.
 */
function reminderWording(event: EventRow, timeZone: string) {
  // A job runs at the quarter hour before it's due.
  const left = event.startsAt.getTime() - now().getTime();
  const twoHours = !event.allDay && Math.abs(left - 2 * HOUR) < QUARTER_HOUR;
  const time = formatChapterTime(event.startsAt, timeZone, "h:mm a");
  const place = event.locations.find((l) => l.text.trim())?.text.trim();
  const link = place ? linkKind(place) : null;
  // A call link reads as its service; a link to no known service is just online.
  // Placeholder copy, not yet worded by the designer.
  const where = link
    ? link === "Link"
      ? "online"
      : `on ${link}`
    : `at ${place}`;
  const placeText = place ? `, ${where}` : "";
  const title = event.title;

  const date = formatChapterTime(event.startsAt, timeZone, "yyyy-MM-dd");
  const day = dayDate(date);
  const days = daysBetween(chapterToday(timeZone), date);
  // Placeholder copy, not yet worded by the designer, except "tomorrow".
  const [on, On] =
    days === 0
      ? ["today", "Today"]
      : days === 1
        ? ["tomorrow", "Tomorrow"]
        : [`on ${day}`, day];
  // An all-day event has no time of day to give.
  const sentence = twoHours
    ? ` starts at ${time}, in 2 hours${placeText}.`
    : ` is ${on}${event.allDay ? "" : ` at ${time}`}${placeText}.`;
  const subject = twoHours
    ? `In 2 hours: ${title}, ${time}`
    : `${On}: ${title}${event.allDay ? "" : `, ${time}`}`;
  const when = event.allDay
    ? `${day}, all day`
    : `${day}, ${time}–${formatChapterTime(event.endsAt, timeZone, "h:mm a")}`;
  return {
    text: [{ text: title, bold: true }, { text: sentence }],
    subject: subject.slice(0, SUBJECT_MAX),
    details: place ? [when, place] : [when],
  };
}
