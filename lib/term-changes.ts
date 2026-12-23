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
  /** HQ starts the term as soon as it's saved. */
  starts?: true;
  /** Nobody has reviewed what carries over to it. */
  unreviewed?: true;
};

/**
 * Whether HQ carries last term over to the term being saved, and whether
 * someone has reviewed what; null when it doesn't, or a new term, which can't
 * have been.
 */
export type Carries = { reviewed: boolean } | "new" | null;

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
  current: { id: string; name: string } | undefined,
  dated: NamedDates | undefined,
  today: string,
  carries: Carries,
): TermQuestion {
  const ahead = next.startsOn > today;
  const day = monthDay(next.startsOn);
  const over = next.endsOn < today;
  // Going back to a term that's over is probably a slip, so its end comes first.
  const ended = over ? `${name} ended on ${monthDay(next.endsOn)}. ` : "";
  const switches = over ? "switch back" : "switch";
  let rest: string;
  // It's over or has begun: what carries over is asked about on its own.
  const carried = carries && ahead;
  if (carried && dated) {
    rest = `Requirements switch to ${name} now. The ones ticked in What carries over come with it. Everything else follows the dates, so it switches on ${day}.`;
  } else if (carried) {
    rest = `${name} starts now, with what's ticked in What carries over. Officers get their permissions on ${day}, its first day.`;
  } else if (dated) {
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
    description: `${ended}${current ? `${current.name} stops being current. ` : ""}${rest}`,
    button: "Make current",
    takesAway: false,
    ...(current && { replaces: current.id }),
    ...(carried && !dated && { starts: true }),
    ...(carried && isUnreviewed(carries) && { unreviewed: true }),
  };
}

const isUnreviewed = (carries: Carries) =>
  carries !== null && carries !== "new" && !carries.reviewed;

/** Before saving starts a term, which can't be undone. */
function startNow(
  next: NamedDates,
  today: string,
  carries: NonNullable<Carries>,
): TermQuestion {
  const title = `Start ${next.name} now?`;
  // HQ starts a term late the evening before, so its first day can be tomorrow.
  const tomorrow = next.startsOn > today;
  if (carries !== "new") {
    return {
      title,
      description: `With these dates it ${tomorrow ? "starts tomorrow, and HQ starts a term just before midnight" : "includes today"}, so what's ticked in What carries over takes effect as soon as you save.`,
      button: "Save and start",
      takesAway: false,
      starts: true,
      ...(isUnreviewed(carries) && { unreviewed: true }),
    };
  }
  const past = next.startsOn < today ? `was ${monthDay(next.startsOn)}` : null;
  const first = tomorrow
    ? "is tomorrow, and HQ starts a term just before midnight"
    : (past ?? "is today");
  return {
    title,
    description: `Its first day ${first}. Last term's officers, roles, requirements and statuses carry over as soon as you save.`,
    button: "Create and start",
    takesAway: false,
    starts: true,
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
  carries = null,
  startsNow,
}: {
  /** The term as it's saved; null for a new one. */
  saved: Marked | null;
  next: Marked;
  others: (Marked & { id: string })[];
  /** Today in the chapter's time zone, "YYYY-MM-DD". */
  today: string;
  carries?: Carries;
  /** HQ has just said saving starts it, which the dates alone didn't show. */
  startsNow?: boolean;
}): TermQuestion[] {
  const asks: TermQuestion[] = [];
  // A new term is carried over only from one before it.
  const over = next.endsOn < today;
  const first = !others.some((t) => t.startsOn < next.startsOn);
  // HQ knows better than a page opened before it began starting terms.
  const comes = startsNow
    ? (carries ?? (saved ? { reviewed: true } : "new"))
    : over || first
      ? null
      : carries;
  // And than one opened while the last term still ran.
  const dated = startsNow
    ? undefined
    : others.find((t) => includesDay(t, today));
  const current = others.find((t) => t.isCurrent);
  // With none to replace, it's asked only when it would start the term.
  const starting = comes && !dated && next.startsOn > today;
  if (next.isCurrent && !saved?.isCurrent && (current || starting)) {
    asks.push(makeCurrent(next.name, next, current, dated, today, comes));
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
  const asked = asks.some((q) => q.starts);
  if (comes && !asked && (startsNow || includesDay(next, today))) {
    asks.push(startNow(next, today, comes));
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
