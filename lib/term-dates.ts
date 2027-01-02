// Term dates are "YYYY-MM-DD" with no time zone, so they're read and written
// as text, never through Date (which would move them by the viewer's zone).

import { SHORT_MONTH_NAMES } from "./month-names.ts";

const parts = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, month: SHORT_MONTH_NAMES[m - 1], d };
};

/** "Aug 24, 2026". */
export function shortDate(iso: string): string {
  const { y, month, d } = parts(iso);
  return `${month} ${d}, ${y}`;
}

/** "Jan 20 – May 15, 2027", or with both years when the term spans two. */
export function termRange(startsOn: string, endsOn: string): string {
  const a = parts(startsOn);
  const b = parts(endsOn);
  if (a.y !== b.y) return `${shortDate(startsOn)} – ${shortDate(endsOn)}`;
  return `${a.month} ${a.d} – ${b.month} ${b.d}, ${b.y}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Fri, Mar 19". */
export function dayDate(iso: string): string {
  const { y, month, d } = parts(iso);
  const weekday = new Date(
    Date.UTC(y, SHORT_MONTH_NAMES.indexOf(month), d),
  ).getUTCDay();
  return `${DAYS[weekday]}, ${month} ${d}`;
}

/** "Mon, Aug 31, 2026": the day with its year, for a date in another year. */
export function dayDateYear(iso: string): string {
  return `${dayDate(iso)}, ${parts(iso).y}`;
}

/** "YYYY-MM-DD" plus some days (minus, for a negative number). */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** Whole days from the first date to the second. */
export function daysBetween(from: string, to: string): number {
  const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
  return Math.round((at(to) - at(from)) / 86_400_000);
}

/** Which week of the term a day is in, and how many it has; null outside it. */
export function termWeek(
  term: { startsOn: string; endsOn: string },
  day: string,
): { number: number; of: number } | null {
  if (day < term.startsOn || day > term.endsOn) return null;
  return {
    number: Math.floor(daysBetween(term.startsOn, day) / 7) + 1,
    of: Math.ceil((daysBetween(term.startsOn, term.endsOn) + 1) / 7),
  };
}

/** "spring-2027": a term's name in an address. */
export const termSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
