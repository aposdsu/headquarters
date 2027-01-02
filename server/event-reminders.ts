import { UUID_SOURCE } from "../lib/uuid.ts";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { isEventReminder, reminderTime } from "../lib/event-reminder.ts";
import { linkKind } from "../lib/locations.ts";
import { daysBetween } from "../lib/repeat.ts";
import { dayDate } from "../lib/term-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import {
  chapterDayStart,
  chapterToday,
  formatChapterTime,
} from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { eventSignUps, events, members } from "./db/schema.ts";
import { notSuggested } from "./events.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { moveWaitingJobs, timeJob } from "./jobs/schedule.ts";
import type { About, Words } from "./notifications/late.ts";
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
    .select(timing)
    .from(events)
    .where(and(inArray(events.id, eventIds), notSuggested));
  for (const row of rows) {
    await timeJob(tx, getQStash(), {
      key: jobKey(row.id),
      kind: EVENT_REMINDER_KIND,
      payload: { eventId: row.id },
      timing: "reminder",
      due: dueOf(row, timeZone),
    });
  }
}

/** What an event's reminder time is worked out from. */
const timing = {
  id: events.id,
  startsAt: events.startsAt,
  createdAt: events.createdAt,
  reminder: events.reminder,
};

const dueOf = (
  row: Pick<typeof events.$inferSelect, "startsAt" | "createdAt" | "reminder">,
  timeZone: string,
) =>
  isEventReminder(row.reminder)
    ? reminderTime(
        row.reminder,
        { starts: row.startsAt, madeAt: row.createdAt },
        timeZone,
      )
    : null;

/** Moves the reminders already waiting, after the chapter's time zone changed. */
export async function moveEventReminders(tx: Database): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  await moveWaitingJobs(tx, [EVENT_REMINDER_KIND], async (job) => {
    const { eventId } = payload.parse(job.payload);
    const [row] = await tx
      .select(timing)
      .from(events)
      .where(eq(events.id, eventId));
    const due = row && dueOf(row, timeZone);
    // An all-day event's start moves too, so its old reminder can be after it.
    return due ? { due, before: row.startsAt } : null;
  });
}

/** The handler for "event-reminder" jobs. */
export function eventReminderHandlers(): Handlers {
  return {
    [EVENT_REMINDER_KIND]: async ({ payload: raw, db }) => {
      const { eventId } = payload.parse(raw);
      const queued = await db.transaction(async (tx) => {
        const words = await reminderWords(tx, eventId);
        if (!words) return false;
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

        await sendNotificationToMembers(tx, memberIds, {
          // One reminder a member for each day the event is on: moved to
          // another day it reminds again, at another time that day it doesn't.
          key: `${jobKey(eventId)}:${words.day}`,
          category: "events",
          kind: "event-reminder",
          icon: "bell",
          text: words.text,
          trueUntil: words.trueUntil,
          push: words.push,
          href: `/events/${eventId}`,
          email: { subject: words.subject, details: words.details },
        });
        return queuedWorkIn(tx);
      });
      if (queued) await deliverSoon();
    },
  };
}

/**
 * What a reminder made earlier says now, when it's only sent now, or null for
 * someone who isn't signed up anymore.
 */
export async function eventReminderNow(
  db: Database,
  { memberId, href }: About,
): Promise<Words | null> {
  const eventId = new RegExp(`^/events/(${UUID_SOURCE})$`, "i").exec(
    href ?? "",
  )?.[1];
  if (!eventId) return null;
  const [signedUp] = await db
    .select({ memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        eq(eventSignUps.memberId, memberId),
        isNull(eventSignUps.cancelledAt),
      ),
    );
  return signedUp ? reminderWords(db, eventId) : null;
}

/**
 * What the event's reminder says now, or null when there's nothing to say: it
 * was cancelled, deleted or changed to no reminder, or it has started.
 */
async function reminderWords(
  db: Database,
  eventId: string,
): Promise<EventWords | null> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (
    !event ||
    event.cancelledAt ||
    event.startsAt <= now() ||
    !isEventReminder(event.reminder) ||
    event.reminder === "none"
  ) {
    return null;
  }
  return reminderWording(event, (await getChapterSettings(db)).timeZone);
}

type EventRow = typeof events.$inferSelect;

/** With the day the event starts on in the chapter's time zone, as yyyy-mm-dd. */
type EventWords = Words & { day: string };

/**
 * What the reminder says: the sentence, its email's subject, and the email's
 * lines of small type. It counts from now rather than from when it was due,
 * since a job can be delivered late.
 */
function reminderWording(event: EventRow, timeZone: string): EventWords {
  // A job runs at the quarter hour before it's due.
  const left = event.startsAt.getTime() - now().getTime();
  const twoHours = !event.allDay && Math.abs(left - 2 * HOUR) < QUARTER_HOUR;
  const time = formatChapterTime(event.startsAt, timeZone, "h:mm a");
  const place = event.locations.find((l) => l.text.trim())?.text.trim();
  const link = place ? linkKind(place) : null;
  // A call link reads as its service; a link to no known service is just online.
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
    day: date,
    text: [{ text: title, bold: true }, { text: sentence }],
    subject: subject.slice(0, SUBJECT_MAX),
    details: place ? [when, place] : [when],
    // "Tomorrow" ends at midnight; "today" and a date hold until it starts.
    trueUntil: twoHours
      ? new Date(event.startsAt.getTime() - 2 * HOUR + QUARTER_HOUR)
      : days === 1
        ? chapterDayStart(date, timeZone)
        : event.startsAt,
    // The day by its date, unless it's today: it may reach a phone tomorrow.
    push: {
      text: `${title} is ${days === 0 ? "today" : `on ${day}`}${event.allDay ? "" : ` at ${time}`}${placeText}.`,
      // An all-day event starts at midnight, while a phone may still be off.
      until: event.allDay ? event.endsAt : event.startsAt,
    },
  };
}
