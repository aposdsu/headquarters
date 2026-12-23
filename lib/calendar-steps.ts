// Where Previous and Next go from a date in one of the Events calendar's
// views, as the address's date. Plain date arithmetic on "2030-03-12" dates,
// in UTC so no time zone shifts them, so the browser can step from a period
// before the server has drawn it.

export type StepView = "list" | "day" | "week" | "month";

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const shiftDays = (d: string, n: number) =>
  iso(new Date(day(d).getTime() + n * DAY_MS));

/**
 * Whether `value` is a real date written "2030-03-12". "2030-02-31" isn't: some
 * browsers roll it over to March and others can't read it at all.
 */
export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = day(value);
  return !Number.isNaN(d.getTime()) && iso(d) === value;
}

/** The Sunday on or before `date`. */
export const sundayOf = (date: string) =>
  shiftDays(date, -day(date).getUTCDay());

/** The first of the month `n` months from the one holding `date`. */
export function monthFrom(date: string, n: number) {
  const d = day(`${date.slice(0, 7)}-01`);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
}

/** The days Month draws: whole weeks from the Sunday on or before the first, six of them, or five when the sixth is all next month. */
export function monthDays(date: string) {
  const start = sundayOf(monthFrom(date, 0));
  const days = Array.from({ length: 42 }, (_, i) => shiftDays(start, i));
  return days[35]! >= monthFrom(date, 1) ? days.slice(0, 35) : days;
}

/**
 * The first and last day whose entries Day or Month has. Both have the ones on
 * either side too, so a swipe on a phone brings in one that's already drawn.
 * For Day that's the weeks on either side: the week strip marks each day that
 * has anything on, and swipes a week at a time.
 */
export function loadedDays(view: "day" | "month", date: string) {
  if (view === "day") {
    const sunday = sundayOf(date);
    return { first: shiftDays(sunday, -7), last: shiftDays(sunday, 13) };
  }
  return {
    first: monthDays(monthFrom(date, -1))[0]!,
    last: monthDays(monthFrom(date, 1)).at(-1)!,
  };
}

/** Previous and Next from the period of `view` that holds `date`. List and Month step by month. */
export function stepsFrom(view: StepView, date: string) {
  if (view === "day")
    return { previous: shiftDays(date, -1), next: shiftDays(date, 1) };
  if (view === "week") {
    const sunday = sundayOf(date);
    return { previous: shiftDays(sunday, -7), next: shiftDays(sunday, 7) };
  }
  return { previous: monthFrom(date, -1), next: monthFrom(date, 1) };
}
