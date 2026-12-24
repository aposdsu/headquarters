/** What says when a term's requirements start: null until officers choose. */
export type StartDay = { requirementsStartOn: string | null };

/**
 * Whether a term's requirements have started by a "YYYY-MM-DD" day. Before
 * they do, and for as long as nobody chooses the day, nobody is behind on
 * anything and nobody is told they are.
 */
export const requirementsStarted = <T extends StartDay>(
  term: T,
  today: string,
): term is T & { requirementsStartOn: string } =>
  term.requirementsStartOn !== null && term.requirementsStartOn <= today;

/** Words for a day outside the term, or null when it's in it or not chosen. */
export const startDayError = (
  day: string | null,
  term: { startsOn: string; endsOn: string },
) =>
  day && (day < term.startsOn || day > term.endsOn)
    ? "Choose a day from the first day to the last."
    : null;

/** The term's form, at the field that chooses the day. */
export const startDayHref = (termId: string) =>
  `/settings/chapter/terms/${termId}#term-requirementsStartOn`;
