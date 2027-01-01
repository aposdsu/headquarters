import { monthDay } from "@/lib/term-changes";
import { dayDate } from "@/lib/term-dates";
import type { CarryOver } from "@/server/term-review";
import type { LeftAlone } from "@/server/term-start";
import { amountFigure, KIND_WORDS } from "../../../../../requirements/figures";

// The sentences on the page where officers review what carries over to a term,
// and on the record it becomes.

/** Why nothing was carried into a term HQ leaves alone. */
export function leftAloneLine(
  term: { name: string; startsOn: string },
  because: LeftAlone,
  begun: boolean,
): string {
  const setUp = "Set up what's missing here";
  if (because === "chosen") {
    return begun
      ? `Nothing carried over to ${term.name}. That was chosen when the app began doing this. ${setUp}.`
      : `Nothing carries over to ${term.name}. That was chosen when the app began doing this. ${setUp}, before it starts on ${dayDate(term.startsOn)}.`;
  }
  if (because === "source-deleted" || because === "first") {
    const deleted = "the term before it was deleted";
    return begun
      ? `Nothing carried over to ${term.name}, because ${because === "first" ? "no term before it had anything set up" : deleted}. ${setUp}.`
      : `Nothing carries over to ${term.name}, because ${because === "first" ? "no term before it has anything set up yet" : deleted}. ${setUp}, before it starts on ${dayDate(term.startsOn)}.`;
  }
  const why =
    because === "began-while-off"
      ? "the app wasn't starting terms by itself when it began"
      : "it was already under way when the app began doing this";
  return `Nothing carried over to ${term.name}, because ${why}. ${setUp}.`;
}

/** "Hours · Potential New Member 10h · Active 15h". */
export const amountsLine = ({
  unit,
  amounts,
}: CarryOver["requirements"][number]) =>
  [
    KIND_WORDS[unit],
    ...amounts.map((a) => `${a.accountType} ${amountFigure(unit, a.amount)}`),
  ].join(" · ");

/** For a role its holder already has for the new term. */
export const alreadyLine = (
  grant: CarryOver["grants"][number],
  term: string,
): string => `${grantLine(grant, true)}, already given for ${term}`;

/** "Group: Executive Board", or for one person, why it starts unticked. */
export function grantLine(
  { holder }: CarryOver["grants"][number],
  started: boolean,
): string {
  if (holder.kind === "member") {
    return started
      ? `Assigned to ${holder.name}`
      : `Assigned to ${holder.name}. Roles assigned to one person start unticked.`;
  }
  const kind = {
    group: "Group",
    position: "Position",
    "account-type": "Account type",
  }[holder.kind];
  return `${kind}: ${holder.name}`;
}

const listed = (names: string[], word: "and" | "or" = "and") =>
  names.length > 1
    ? `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`
    : names[0]!;
export const namedLine = (names: string[], term: string) =>
  `${listed(names)}, named for ${term}`;

export const emptyLine = (empty: string[]) =>
  `Nobody holds ${listed(empty, "or")}, so ${empty.length > 1 ? "they start" : "it starts"} empty.`;

/** How many are named before they're only counted. */
const NAMED = 3;

export function alreadySetLines(
  set: CarryOver["statuses"]["alreadySet"],
  term: string,
): string[] {
  if (set.length > NAMED) {
    return [
      `${set.length} members already have a status for ${term}, and keep it.`,
    ];
  }
  return set.map(
    (m) => `${m.name} is already set to ${m.status} for ${term}, and stays so.`,
  );
}

export function withoutStatusLine(n: number, term: string, started: boolean) {
  const have = n === 1 ? "1 member has" : `${n} members have`;
  return started
    ? `${have} no status in ${term}.`
    : `${have} no status, so they start ${term} without one.`;
}

/** After saving, on the way back to Terms. */
export const savedLine = ({ term, requirementsMoved }: CarryOver) =>
  requirementsMoved
    ? `Saved. The rest starts on ${monthDay(term.startsOn)}.`
    : `Saved. ${term.name} starts with these on ${monthDay(term.startsOn)}.`;
