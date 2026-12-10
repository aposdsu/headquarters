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

/** Today's date in the chapter's time zone, as "YYYY-MM-DD", the way terms store dates. */
export function chapterToday(timeZone: string): string {
  return formatChapterTime(now(), timeZone, "yyyy-MM-dd");
}
