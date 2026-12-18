import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { now } from "./clock.ts";

// Times are stored in UTC and shown in the chapter's time zone, a chapter
// setting (getChapterSettings(db).timeZone). Pages and emails format every
// time through here, so daylight saving is handled in one place.

/** A time in the chapter's time zone, with a date-fns pattern such as "MMM d, h:mm a". */
export function formatChapterTime(
  at: Date,
  timeZone: string,
  pattern: string,
): string {
  return format(new TZDate(at, timeZone), pattern);
}

/** Midnight of a "YYYY-MM-DD" day in the chapter's time zone, `plusDays` later. */
export function chapterDayStart(
  value: string,
  timeZone: string,
  plusDays = 0,
): Date {
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return new Date(new TZDate(y, m - 1, d + plusDays, timeZone).getTime());
}

/**
 * A time of day, on a "YYYY-MM-DD" day in the chapter's time zone, `plusDays`
 * later (earlier, for a negative number). `hour` is 0 to 23 on the clock
 * there, so a day with daylight saving still lands on it.
 */
export function chapterTimeOnDay(
  value: string,
  timeZone: string,
  hour: number,
  plusDays = 0,
): Date {
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return new Date(new TZDate(y, m - 1, d + plusDays, hour, timeZone).getTime());
}

/** Today's date in the chapter's time zone, as "YYYY-MM-DD", the way terms store dates. */
export function chapterToday(timeZone: string): string {
  return formatChapterTime(now(), timeZone, "yyyy-MM-dd");
}
