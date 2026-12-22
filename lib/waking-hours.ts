import { TZDate } from "@date-fns/tz";

// A held waiting-list spot counts only waking hours, so an offer made at
// night waits until morning. The window is two "HH:mm" times of day in the
// chapter's time zone, start before end.

export type WakingHours = { start: string; end: string };

const HOUR_MS = 60 * 60 * 1000;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Whether a value is an "HH:mm" time of day. */
export function isClockTime(value: string): boolean {
  return CLOCK.test(value);
}

/** "08:30" as minutes after midnight, 510. */
export function minutesOf(clock: string): number {
  const [h, m] = clock.split(":").map(Number);
  return h! * 60 + m!;
}

/** Minutes after midnight as an "HH:mm" time of day: 510 is "08:30". */
export function clockOf(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Whether the window's start comes before its end, as a window must. */
export function isWakingWindow(hours: WakingHours): boolean {
  return (
    isClockTime(hours.start) &&
    isClockTime(hours.end) &&
    minutesOf(hours.start) < minutesOf(hours.end)
  );
}

/** A time of day on the day `on` falls on in the zone, as an instant. */
function onDay(on: Date, clock: string, timeZone: string, plusDays = 0): Date {
  const day = new TZDate(on, timeZone);
  const minutes = minutesOf(clock);
  return new Date(
    new TZDate(
      day.getFullYear(),
      day.getMonth(),
      day.getDate() + plusDays,
      Math.floor(minutes / 60),
      minutes % 60,
      0,
      timeZone,
    ).getTime(),
  );
}

/** `at` when it's inside waking hours, else when they next start. */
export function nextWaking(
  at: Date,
  waking: WakingHours,
  timeZone: string,
): Date {
  const opens = onDay(at, waking.start, timeZone);
  if (at < opens) return opens;
  return at < onDay(at, waking.end, timeZone)
    ? at
    : onDay(at, waking.start, timeZone, 1);
}

/**
 * When a hold of `hours` that starts at `from` ends, counting only the time
 * inside the waking window: 3 hours from 9 pm with 8 am to 10 pm is 10 am
 * the next day.
 */
export function wakingDeadline(
  from: Date,
  hours: number,
  waking: WakingHours,
  timeZone: string,
): Date {
  let left = hours * HOUR_MS;
  let at = from;
  // A window a day, so a hold of any length ends within a few loops.
  for (;;) {
    at = nextWaking(at, waking, timeZone);
    const room = onDay(at, waking.end, timeZone).getTime() - at.getTime();
    if (left <= room) return new Date(at.getTime() + left);
    left -= room;
    at = onDay(at, waking.start, timeZone, 1);
  }
}

/** "08:00" as "8 AM", "22:30" as "10:30 PM". */
export function clockWords(clock: string): string {
  const minutes = minutesOf(clock);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const half = hour < 12 ? "AM" : "PM";
  return minute === 0
    ? `${h12} ${half}`
    : `${h12}:${String(minute).padStart(2, "0")} ${half}`;
}
