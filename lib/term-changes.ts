import { addDays, shortDate } from "./term-dates.ts";

// What changing a term changes for everyone. Officers' permissions follow the
// terms' dates: they have them while a term includes today. The term marked
// current is what requirements use, and everything else between terms.

type Dates = { startsOn: string; endsOn: string };
type NamedDates = Dates & { name: string };
type Marked = NamedDates & { isCurrent: boolean };

export const includesDay = (term: Dates, day: string) =>
  term.startsOn <= day && day <= term.endsOn;

/** Whether new dates move today out of a term, which ends officers' permissions at once. */
export const leavesToday = (from: Dates, to: Dates, today: string) =>
  includesDay(from, today) && !includesDay(to, today);

/** "May 8". */
export const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");

export type TermQuestion = {
  title: string;
  description: string;
  button: string;
  /** Saving takes officers' permissions away today. */
  takesAway: boolean;
  /** The id of the term that stops being current. */
  replaces?: string;
};

export const outsideToday = (name: string): TermQuestion => ({
  title: `${name} won't include today`,
  description:
    "Officers lose their permissions as soon as you save. Only admins have theirs until a term includes today.",
  button: "Change dates",
  takesAway: true,
});

function makeCurrent(
  name: string,
  next: Dates,
  current: { id: string; name: string },
  others: NamedDates[],
  today: string,
): TermQuestion {
  const dated = others.find((t) => includesDay(t, today));
  const ahead = next.startsOn > today;
  const day = monthDay(next.startsOn);
  const over = next.endsOn < today;
  // Going back to a term that's over is probably a slip, so its end comes first.
  const ended = over ? `${name} ended on ${monthDay(next.endsOn)}. ` : "";
  const switches = over ? "switch back" : "switch";
  let rest: string;
  if (dated) {
    rest = `Requirements ${switches} to ${name} now. Everything else follows the dates, so it ${ahead ? `switches on ${day}` : `stays on ${dated.name}`}.`;
  } else if (over) {
    rest = `HQ switches back to ${name} now, and only admins have their permissions until a term includes today.`;
  } else if (ahead) {
    rest = `HQ switches to ${name} now, and officers get their permissions on ${day}, its first day.`;
  } else {
    rest = `Requirements switch to ${name} now. Everything else follows the dates, so it uses ${name} already.`;
  }
  return {
    title: `Make ${name} the current term?`,
    description: `${ended}${current.name} stops being current. ${rest}`,
    button: "Make current",
    takesAway: false,
    replaces: current.id,
  };
}

function changeLastDay(
  saved: NamedDates,
  endsOn: string,
  others: NamedDates[],
): TermQuestion {
  const day = monthDay(endsOn);
  const was = monthDay(saved.endsOn);
  const following = others
    .filter((t) => t.startsOn > endsOn)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
  const until = following
    ? `${following.name} starts on ${monthDay(following.startsOn)}`
    : "a term includes that day";
  // With no day between the two terms, there's no time without permissions.
  const gap = following?.startsOn !== addDays(endsOn, 1);
  return {
    title: `Change ${saved.name}'s last day to ${day}?`,
    description:
      endsOn > saved.endsOn
        ? `Officers keep their permissions until the end of ${day}, not ${was}.`
        : `Officers whose position has no hand-over lose their permissions at the end of ${day}, not ${was}.${gap ? ` After that, only admins have theirs until ${until}.` : ""}`,
    button: "Change last day",
    takesAway: false,
  };
}

/** What saving the term form asks first, in the order it asks. */
export function termQuestions({
  saved,
  next,
  others,
  today,
}: {
  /** The term as it's saved; null for a new one. */
  saved: Marked | null;
  next: Marked;
  others: (Marked & { id: string })[];
  /** Today in the chapter's time zone, "YYYY-MM-DD". */
  today: string;
}): TermQuestion[] {
  const asks: TermQuestion[] = [];
  const current = others.find((t) => t.isCurrent);
  if (next.isCurrent && !saved?.isCurrent && current) {
    asks.push(makeCurrent(next.name, next, current, others, today));
  }
  if (saved && leavesToday(saved, next, today)) {
    asks.push(outsideToday(saved.name));
  } else if (
    saved &&
    includesDay(saved, today) &&
    next.endsOn !== saved.endsOn
  ) {
    asks.push(changeLastDay(saved, next.endsOn, others));
  }
  return asks;
}

/**
 * What to say about a term marked current while no term includes today: the
 * mark gives nobody permissions, so only admins have theirs. Null when one
 * does, or while the term's dates aren't filled in.
 */
export function noPermissionsToday(
  term: Dates,
  others: NamedDates[],
  today: string,
): string | null {
  if (!term.startsOn || !term.endsOn) return null;
  if ([term, ...others].some((t) => includesDay(t, today))) return null;
  const next = officersTerm([{ ...term, name: "this term" }, ...others], today);
  // Placeholder copy, not yet worded by the designer.
  return next
    ? `Officers can't use their permissions until ${monthDay(next.startsOn)}, when ${next.name} starts. If it has already started, change its first day.`
    : "Officers can't use their permissions, because no term includes today. Add the term you're in, or change this one's dates.";
}

/** The term officers have their permissions in: today's, or the next to start. */
export const officersTerm = <T extends Dates>(
  terms: T[],
  today: string,
): T | undefined =>
  terms.find((t) => includesDay(t, today)) ??
  terms
    .filter((t) => t.startsOn > today)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];

/** A kind of record a term has; no count for one it has or hasn't. */
export type TermRecords = { label: string; count?: number };

/** "14 positions held", or "dues amounts". */
export const recordsText = ({ label, count }: TermRecords) =>
  count === undefined ? label : `${count} ${label}`;
