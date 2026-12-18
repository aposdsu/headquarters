import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { dayDate } from "./term-dates.ts";

// When an event's reminder goes out. Each event sets its own, so the form shows
// the time and the actions that save the event time its reminder job from the
// same rule.

export const EVENT_REMINDERS = [
  "evening-before",
  "24-hours-before",
  "2-hours-before",
  "none",
] as const;
export type EventReminder = (typeof EVENT_REMINDERS)[number];

export const DEFAULT_EVENT_REMINDER: EventReminder = "evening-before";

const HOUR = 60 * 60 * 1000;
const EVENING_HOUR = 18;

/**
 * An event made less than this far ahead has no evening before to wait for, so
 * its "evening before" reminder goes 2 hours before it starts instead.
 */
const A_DAY = 24 * HOUR;

/** When "evening before" falls back to 2 hours before: the event is less than a day away when made. */
export function eveningFallsBack(event: { starts: Date; madeAt: Date }) {
  return event.starts.getTime() - event.madeAt.getTime() < A_DAY;
}

/**
 * When the reminder goes out, or null for "none". The evening before is 6 PM
 * on the day before the event's start date in the chapter's time zone, or 2
 * hours before the start when the event was made less than a day ahead (an
 * all-day event counts from its midnight start).
 */
export function reminderTime(
  reminder: EventReminder,
  event: { starts: Date; madeAt: Date },
  timeZone: string,
): Date | null {
  const start = event.starts.getTime();
  switch (reminder) {
    case "none":
      return null;
    case "24-hours-before":
      return new Date(start - A_DAY);
    case "2-hours-before":
      return new Date(start - 2 * HOUR);
    case "evening-before": {
      if (eveningFallsBack(event)) return new Date(start - 2 * HOUR);
      const day = new TZDate(event.starts, timeZone);
      return new Date(
        new TZDate(
          day.getFullYear(),
          day.getMonth(),
          day.getDate() - 1,
          EVENING_HOUR,
          timeZone,
        ).getTime(),
      );
    }
  }
}

/** The reminder an event saved, read back from the database's text. */
export function isEventReminder(value: string): value is EventReminder {
  return (EVENT_REMINDERS as readonly string[]).includes(value);
}

/** The moment a date ("2027-03-02") and a minute of that day are in the chapter's time zone. */
export function wallInstant(date: string, minutes: number, timeZone: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(
    new TZDate(
      y!,
      m! - 1,
      d!,
      Math.floor(minutes / 60),
      minutes % 60,
      timeZone,
    ).getTime(),
  );
}

/** The event form's choices, each with the line under its name. */
export const REMINDER_CHOICES: readonly {
  value: EventReminder;
  label: string;
  description: string;
}[] = [
  {
    value: "evening-before",
    label: "6 PM the evening before",
    description: "Or 2 hours before, for an event made less than a day ahead",
  },
  {
    value: "24-hours-before",
    label: "24 hours before",
    description: "At this time the day before",
  },
  {
    value: "2-hours-before",
    label: "2 hours before",
    description: "Two hours before it starts",
  },
  { value: "none", label: "No reminder", description: "Nobody is reminded" },
];

/**
 * What the form says under its Reminder field: when it goes out for the
 * event's start as typed, or that the time has passed. Null for "none".
 */
export function reminderLine(
  reminder: EventReminder,
  event: { starts: Date; madeAt: Date },
  now: Date,
  timeZone: string,
  repeating: boolean,
): { text: string; passed: boolean; note: string | null } | null {
  const at = reminderTime(reminder, event, timeZone);
  if (!at) return null;
  const note = repeating
    ? "Each date's reminder goes out at its own time."
    : null;
  if (at.getTime() <= now.getTime()) {
    return {
      text: "That time has passed, so no reminder goes out. Choose 2 hours before, or another time.",
      passed: true,
      note,
    };
  }
  const zoned = new TZDate(at, timeZone);
  const clock = format(zoned, "h:mm a");
  if (reminder === "evening-before" && eveningFallsBack(event)) {
    return {
      text: `Goes out 2 hours before, at ${clock}: this event is less than a day away.`,
      passed: false,
      note,
    };
  }
  const day = dayDate(format(zoned, "yyyy-MM-dd"));
  return {
    text: `Goes out ${day} at ${clock}${repeating ? " for this date" : ""}.`,
    passed: false,
    note,
  };
}
