import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { addDays } from "./repeat";

type Start = { date: string; time: number | null };

/**
 * When a new event's sign-ups lock until someone chooses: 5:00 PM the day
 * before it starts, or at the start when that has already passed. Dates and
 * times are the chapter's.
 */
export function defaultSignUpsLock(
  start: Start,
  now: Date,
  timeZone: string,
): Start {
  const lock = { date: addDays(start.date, -1), time: 17 * 60 };
  const passed =
    `${lock.date}T17:00` <=
    format(new TZDate(now, timeZone), "yyyy-MM-dd'T'HH:mm");
  return passed ? start : lock;
}
