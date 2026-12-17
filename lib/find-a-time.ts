import { addDays, format, parse } from "date-fns";
import { FIRST_HOUR, SLOTS } from "./heat";

// Picking an event's time on the heat map: how a stretch of cells and the
// event's date and times turn into each other, and what a drag does to a
// stretch. Dates are "yyyy-MM-dd" wall dates and times are minutes after
// midnight, as the event form keeps them; the map's days run Sunday first.

/** A date and a time of day, as the event form keeps them. */
export type When = { date: string; time: number | null };

/** A stretch of cells in one day of the week shown: `to` is the first cell after it. */
export type Stretch = { day: number; from: number; to: number };

/** The rows a phone or tablet shows around the event, 6 hours of half hours. */
export const WINDOW = 12;

const parseDate = (date: string) => parse(date, "yyyy-MM-dd", new Date(0));
const formatDate = (d: Date) => format(d, "yyyy-MM-dd");

/** The Sunday on or before a date. */
export function sundayOf(date: string): string {
  const d = parseDate(date);
  return formatDate(addDays(d, -d.getDay()));
}

/** A week's Sunday kept between the first and last week the map reads. */
export function clampWeek(week: string, first: string, last: string): string {
  return week < first ? first : week > last ? last : week;
}

/** The date of one day of the week shown. */
export function dayDate(weekStart: string, day: number): string {
  return formatDate(addDays(parseDate(weekStart), day));
}

/** Minutes after midnight of a row's start. */
export const slotMinutes = (slot: number) => FIRST_HOUR * 60 + slot * 30;

/**
 * The event's time as cells of the week shown, or null when it can't be
 * outlined: all day, over more than one day, outside the week, or outside
 * the hours the map shows.
 */
export function stretchOf(
  weekStart: string,
  start: When,
  end: When,
  allDay: boolean,
): Stretch | null {
  if (allDay || start.date !== end.date) return null;
  if (start.time === null || end.time === null) return null;
  const day = Math.round(
    (parseDate(start.date).getTime() - parseDate(weekStart).getTime()) /
      86_400_000,
  );
  if (day < 0 || day > 6) return null;
  const from = (start.time - FIRST_HOUR * 60) / 30;
  const to = (end.time - FIRST_HOUR * 60) / 30;
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    // A time between half hours takes the cells it touches.
    const a = Math.floor(from);
    const b = Math.ceil(to);
    return a >= 0 && b <= SLOTS && b > a ? { day, from: a, to: b } : null;
  }
  return from >= 0 && to <= SLOTS && to > from ? { day, from, to } : null;
}

/** The start and end an outline sets on the event. */
export function timesOf(
  weekStart: string,
  s: Stretch,
): { start: When; end: When } {
  const date = dayDate(weekStart, s.day);
  return {
    start: { date, time: slotMinutes(s.from) },
    end: { date, time: slotMinutes(s.to) },
  };
}

/** The first of the 12 rows a phone or tablet shows, around the event's time. */
export function windowStart(s: Stretch | null): number {
  const last = SLOTS - WINDOW;
  if (!s) return last;
  const centre = Math.floor((s.from + s.to) / 2);
  return Math.min(last, Math.max(0, centre - WINDOW / 2));
}

/** What the pointer is doing to the map. */
export type Drag =
  | { mode: "pick"; day: number; anchor: number }
  | { mode: "move"; offset: number; length: number }
  | { mode: "top"; day: number; to: number }
  | { mode: "bottom"; day: number; from: number };

/** The stretch a drag makes with the pointer over a cell. */
export function dragTo(drag: Drag, day: number, slot: number): Stretch {
  switch (drag.mode) {
    case "pick":
      return {
        day: drag.day,
        from: Math.min(drag.anchor, slot),
        to: Math.max(drag.anchor, slot) + 1,
      };
    case "move": {
      const from = Math.min(
        SLOTS - drag.length,
        Math.max(0, slot - drag.offset),
      );
      return { day, from, to: from + drag.length };
    }
    case "top":
      return { day: drag.day, from: Math.min(slot, drag.to - 1), to: drag.to };
    case "bottom":
      return {
        day: drag.day,
        from: drag.from,
        to: Math.max(slot + 1, drag.from + 1),
      };
  }
}
