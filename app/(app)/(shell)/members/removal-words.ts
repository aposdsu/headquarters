import { plural } from "@/lib/counted-words";
import { money } from "@/lib/money";
import type { KeptAddress } from "@/server/members/addresses";
import type { RemovalImpact } from "@/server/members/removal-impact";

// How the confirmations say what removing a member ends.

/** The first few of `count` things, some of which may have no name to show. */
function some(names: string[], count: number, most: number): string | null {
  const shown = names.slice(0, most);
  if (!shown.length) return null;
  const more = count - shown.length;
  return `${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

const tasksEnd = (n: number) =>
  `${plural(n, "open task")} no longer ${n === 1 ? "applies" : "apply"}`;

/** Each thing it ends, in words, with what it is under it. */
export function removalLines({ positions, events, tasks }: RemovalImpact) {
  return {
    positions: positions.length > 0 && {
      title: `Leaves ${plural(positions.length, "position")}`,
      detail: positions.map((p) => `${p.name}, ${p.term}`).join("; "),
    },
    events: events.count > 0 && {
      title: `Comes off ${plural(events.count, "upcoming sign-up")}`,
      detail: some(events.first ? [events.first] : [], events.count, 1),
    },
    tasks: tasks.count > 0 && {
      title: tasksEnd(tasks.count),
      detail: some(tasks.titles, tasks.count, 3),
    },
  };
}

/** The same on one line: "Leaves 1 position, comes off 3 sign-ups, owes $55.00". */
export function removalSummary(impact: RemovalImpact): string {
  const { positions, events, tasks, owedCents } = impact;
  const ends = [
    positions.length > 0 && `leaves ${plural(positions.length, "position")}`,
    events.count > 0 && `comes off ${plural(events.count, "sign-up")}`,
    tasks.count > 0 && tasksEnd(tasks.count),
  ].filter((part) => part !== false);
  if (!ends.length) ends.push("No positions, upcoming sign-ups or open tasks");
  if (typeof owedCents === "number") ends.push(`owes ${money(owedCents)}`);
  const line = ends.join(", ");
  return line[0].toUpperCase() + line.slice(1);
}

const WHY_KEPT = {
  replies: "where replies to the app's emails go",
  contact: "the chapter's contact address",
  advisor: "the advisor's address",
};

const WHERE_TO_CHANGE = {
  replies: "change it in Settings, under General,",
  contact: "ask whoever looks after the app's hosting to change it",
  advisor: "ask the system admin to change it",
};

/**
 * Why emails of theirs keep their calendars, and who can change that. HQ
 * doesn't go back to it afterwards, so each says to do it first.
 */
export function keepsCalendarsLine(
  kept: KeptAddress[],
  before: "remove them" | "delete their account",
) {
  if (!kept.length) return null;
  return {
    title: "An email of theirs keeps its Google calendars",
    detail: kept
      .map((k) => {
        const [why, change] =
          k.as === "position"
            ? [`${k.name}'s account`, "change it on that position's page"]
            : [WHY_KEPT[k.as], WHERE_TO_CHANGE[k.as]];
        return `It's also ${why}. If that should change, ${change} before you ${before}.`;
      })
      .join(" "),
  };
}
