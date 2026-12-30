import { addDays, dayDate, daysBetween } from "./term-dates.ts";

/** The day the "You're behind" email goes out: this many days before the term ends. */
export const behindEmailDay = (endsOn: string, days: number) =>
  addDays(endsOn, -days);

/**
 * Says when the current term's email goes out, worked out the way the daily
 * sweep does. A day that has already passed means no email this term.
 */
export function behindEmailLine(
  term: { name: string; endsOn: string },
  days: number,
  today: string,
): string {
  const left = daysBetween(today, term.endsOn);
  const ends = `${term.name} ends in ${left} ${left === 1 ? "day" : "days"}`;
  const wait = daysBetween(today, behindEmailDay(term.endsOn, days));
  if (wait < 0) return `${ends}, so this term's email won't go out.`;
  if (wait === 0) return `${ends}, so this term's email goes out today.`;
  if (wait === 1) return `${ends}, so this term's email goes out tomorrow.`;
  return `${ends}, so this term's email goes out on ${dayDate(behindEmailDay(term.endsOn, days))}.`;
}
