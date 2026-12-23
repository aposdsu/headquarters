import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import type { When } from "./announcement-windows.ts";

// A date and a time of day as a form holds them, in the chapter's time zone.

/** The wall-clock time the server's actions take: "2027-03-19T09:00". */
export const wall = ({ date, time }: When) =>
  `${date}T${String(Math.floor(time / 60)).padStart(2, "0")}:${String(time % 60).padStart(2, "0")}`;

/** "Fri, Mar 19, 9:00 AM". */
export const whenLabel = ({ date, time }: When) => {
  const [y, m, d] = date.split("-").map(Number);
  return format(
    new Date(y!, m! - 1, d!, Math.floor(time / 60), time % 60),
    "EEE, MMM d, h:mm a",
  );
};

/** The chapter's date and minutes after midnight at `iso`. */
export function chapterWhen(iso: string, timeZone: string): When {
  const at = new TZDate(new Date(iso), timeZone);
  return {
    date: format(at, "yyyy-MM-dd"),
    time: at.getHours() * 60 + at.getMinutes(),
  };
}
