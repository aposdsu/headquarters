import { differenceInCalendarDays, parseISO } from "date-fns";
import { formatChapterTime } from "@/server/chapter-time";

// Dates as the Blog writes them, in the chapter's time zone.

/** "Mar 12", with the year when it isn't this one. */
export function shortDay(iso: string, timeZone: string, nowIso: string) {
  const year = (at: string) =>
    formatChapterTime(new Date(at), timeZone, "yyyy");
  return formatChapterTime(
    new Date(iso),
    timeZone,
    year(iso) === year(nowIso) ? "MMM d" : "MMM d, yyyy",
  );
}

/** "Fri, Mar 12". */
export const weekday = (iso: string, timeZone: string) =>
  formatChapterTime(new Date(iso), timeZone, "EEE, MMM d");

/** "Fri, Mar 12, 9:00 AM". */
export const dayAndTime = (iso: string, timeZone: string) =>
  formatChapterTime(new Date(iso), timeZone, "EEE, MMM d, h:mm a");

/** "March 2027" for "2027-03". */
export function monthName(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(y!, m! - 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

/** "9:12 AM". */
export const clock = (iso: string, timeZone: string) =>
  formatChapterTime(new Date(iso), timeZone, "h:mm a");

/** "Today, 9:12 AM", "Yesterday, 10:05 PM" or "Sun, Mar 14, 4:30 PM". */
export function versionTime(iso: string, timeZone: string, nowIso: string) {
  const day = (at: string) =>
    formatChapterTime(new Date(at), timeZone, "yyyy-MM-dd");
  const daysAgo = differenceInCalendarDays(
    parseISO(day(nowIso)),
    parseISO(day(iso)),
  );
  if (daysAgo > 1) return dayAndTime(iso, timeZone);
  return `${daysAgo === 1 ? "Yesterday" : "Today"}, ${clock(iso, timeZone)}`;
}
