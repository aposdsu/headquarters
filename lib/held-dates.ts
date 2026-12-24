import { shortDate } from "./term-dates.ts";

// When someone held a position they were taken off. Days are "yyyy-mm-dd" in
// the chapter's time zone.

/** `from` is null when HQ wasn't keeping the day they were given it. */
export type HeldDates = { from: string | null; until: string };

/**
 * The part of a holding that fell in its term, since someone can be named
 * before the term begins. Null when the term's dates have since moved past it.
 */
export function heldInTerm(
  { heldFrom, endedOn }: { heldFrom: string | null; endedOn: string },
  termStartsOn: string,
): HeldDates | null {
  if (endedOn < termStartsOn) return null;
  return {
    from: heldFrom && heldFrom < termStartsOn ? termStartsOn : heldFrom,
    until: endedOn,
  };
}

/** "Oct 2 to Nov 14, 2026", or "Until Nov 14, 2026" with no first day. */
export function heldDates({ from, until }: HeldDates): string {
  // Placeholder copy, not yet worded by the designer.
  if (!from) return `Until ${shortDate(until)}`;
  if (from === until) return shortDate(until);
  // The year is said once when both days are in it.
  const first =
    from.slice(0, 4) === until.slice(0, 4)
      ? shortDate(from).replace(/, \d+$/, "")
      : shortDate(from);
  return `${first} to ${shortDate(until)}`;
}
