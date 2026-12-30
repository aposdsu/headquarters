import { addDays, differenceInMinutes, format } from "date-fns";
import { WINDOW_DAYS } from "./announcements.ts";

// The window a banner or pop-up shows in, as the announcement form checks it
// before asking the server (which checks it again, in its own words).

/** A wall-clock time in the chapter's time zone. */
export type When = { date: string; time: number };

/** A banner's or pop-up's window; "Until" starts empty because it's required. */
export type WindowState = { from: When; until: When | null };

const asDate = ({ date, time }: When) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!, Math.floor(time / 60), time % 60);
};

const LAST_QUARTER_HOUR = 23 * 60 + 45;

/**
 * The first day with a quarter hour still to come: today, or tomorrow in the
 * day's last 15 minutes.
 */
export function firstDayToPost(now: When): string {
  if (now.time < LAST_QUARTER_HOUR) return now.date;
  return format(addDays(asDate(now), 1), "yyyy-MM-dd");
}

/**
 * What's wrong with a window, in the words the server uses. It counts from
 * when the announcement posts (`posting`), so an earlier "from" is moved up to
 * it, and it may run up to 30 days from the later of that and `now`.
 */
export function windowError(
  noun: "banner" | "pop-up",
  w: WindowState,
  now: When,
  posting: When,
): string | undefined {
  if (!w.until) return `Choose when the ${noun} ends.`;
  const from = asDate(w.from);
  const until = asDate(w.until);
  const start = asDate(posting) > from ? asDate(posting) : from;
  if (until <= asDate(now)) return "Choose a time that hasn't passed.";
  if (until <= start) return `Choose a time after the ${noun} starts.`;
  const base = asDate(posting) > asDate(now) ? asDate(posting) : asDate(now);
  if (differenceInMinutes(until, base) > WINDOW_DAYS * 24 * 60) {
    return `A ${noun} can show for up to ${WINDOW_DAYS} days.`;
  }
  return undefined;
}
