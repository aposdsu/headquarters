import { monthDay } from "@/lib/term-changes";
import type { NothingToCopy, SwitchOnTerm } from "@/server/term-start";

// The words for "Start a new term", whose switch settles which of the terms
// there are the app carries over.

/** The boxes someone has changed in the question, by the term's id. */
export type Ticks = Record<string, boolean>;

export const isTicked = (term: SwitchOnTerm, ticks: Ticks) =>
  ticks[term.id] ?? term.ticked;

/** The chosen terms, as saving the switch takes them. */
export function chosenTerms(terms: SwitchOnTerm[], ticks: Ticks) {
  const choices = terms.filter((t) => t.what === "choose");
  const ids = (list: SwitchOnTerm[]) => list.map((t) => t.id);
  return {
    carry: ids(choices.filter((t) => isTicked(t, ticks))),
    leave: ids(choices.filter((t) => !isTicked(t, ticks))),
    firstDays: Object.fromEntries(terms.map((t) => [t.id, t.startsOn])),
  };
}

/**
 * The switch has been on for everyone before, so its choices were made then.
 * Only after that is a term carried over with no choice.
 */
export const settledBefore = (terms: SwitchOnTerm[]) =>
  terms.some((t) => t.settledOn || t.what === "carry");

/** With no choice for any of them. */
function leftAsTheyAre(terms: SwitchOnTerm[]): string {
  if (terms.length > 1) return "The app leaves these terms as they are:";
  return terms[0]!.because === "under-way"
    ? "The app leaves the term that's under way as it is:"
    : "The app leaves this term as it is:";
}

/** What the question says before the terms, and after them. */
export function questionWords(terms: SwitchOnTerm[]) {
  if (!terms.length) {
    return {
      before:
        "There are no terms to decide about. Each term added from now on is carried over from the one before it.",
      after: null,
    };
  }
  if (settledBefore(terms)) {
    return {
      before: "What was chosen when it was first switched on still stands:",
      after: null,
    };
  }
  return {
    before: terms.some((t) => t.what === "choose")
      ? "What you choose here is final for the terms there are:"
      : leftAsTheyAre(terms),
    after: "Each term added from now on is carried over.",
  };
}

const near = ({ daysAway }: SwitchOnTerm) =>
  daysAway === 1 ? "tomorrow" : `in ${daysAway} days`;

const carriedOver = ({ from, startsOn }: SwitchOnTerm) =>
  `Carried over from ${from} on ${monthDay(startsOn)}`;

const nothingYet = (why: NothingToCopy) =>
  `Nothing to carry over yet: ${why === "first" ? "no term before it has anything set up" : "the term before it was deleted"}`;

/** A term's line on the page, and in the question when there's no choice. */
export function termLine(term: SwitchOnTerm): string {
  if (term.nothingYet) return nothingYet(term.nothingYet);
  if (term.what === "choose") {
    return term.ticked
      ? `${carriedOver(term)}, unless you choose otherwise when you turn this on`
      : `Starts ${near(term)}, so it isn't carried over unless you choose it when you turn this on`;
  }
  if (term.what === "carry") return carriedOver(term);
  const why = {
    "under-way": "it's under way",
    chosen: `chosen on ${term.settledOn && monthDay(term.settledOn)}`,
    "began-while-off": "it began while this was off",
    first: "no term before it had anything set up",
    "source-deleted": "the term before it was deleted",
  }[term.because!];
  return `Left as it is: ${why}`;
}

const counted = (n: number, one: string, many: string) =>
  n ? [`the ${n} ${n === 1 ? one : many}`] : [];

/** The line under a term's checkbox, which changes with the tick. */
export function choiceLine(term: SwitchOnTerm, ticked: boolean): string {
  const day = monthDay(term.startsOn);
  if (ticked && term.nothingYet) {
    return `${nothingYet(term.nothingYet)}. The app looks again the evening before ${day}.`;
  }
  if (ticked) {
    const kept = [
      ...counted(term.people, "person already named", "people already named"),
      ...counted(term.statuses, "status already set", "statuses already set"),
    ];
    return [
      `Officers, roles, requirements and statuses from ${term.from}, on ${day}.`,
      ...(kept.length ? [`Keeps ${kept.join(" and ")}.`] : []),
    ].join(" ");
  }
  return [
    ...(term.ticked
      ? []
      : [
          `Not ticked, because it starts ${near(term)} and there's little time to review it.`,
        ]),
    `It starts on ${day} with only what's been set up by hand.`,
  ].join(" ");
}

/** What stops once it isn't on for everyone, naming the next term that waits for it. */
export function stopWords(terms: SwitchOnTerm[]): string {
  const next = terms.find((t) => t.what === "carry" && !t.nothingYet);
  return [
    "No term starts by itself and no reminders go out.",
    ...(next
      ? [
          `${next.name} won't have last term's officers on ${monthDay(next.startsOn)} unless this is back on by then.`,
        ]
      : []),
  ].join(" ");
}
