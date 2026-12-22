import { plural } from "@/lib/family-tree";
import { money } from "@/lib/money";
import type { RemovalImpact } from "@/server/members/removal-impact";

// How the confirmations say what removing a member ends.

const some = (names: string[], shown: number) =>
  names.length > shown
    ? `${names.slice(0, shown).join(", ")}, and ${names.length - shown} more`
    : names.join(", ");

const tasksEnd = (n: number) =>
  `${plural(n, "open task")} no longer ${n === 1 ? "applies" : "apply"}`;

/** Each thing it ends, in words, with what it is under it. */
export function removalLines({ positions, events, tasks }: RemovalImpact) {
  const others = events.count - 1;
  return {
    positions: positions.length > 0 && {
      title: `Leaves ${plural(positions.length, "position")}`,
      detail: positions.map((p) => `${p.name}, ${p.term}`).join("; "),
    },
    events: events.count > 0 && {
      title: `Comes off ${plural(events.count, "upcoming sign-up")}`,
      detail:
        events.first && others > 0
          ? `${events.first}, and ${others} more`
          : events.first,
    },
    tasks: tasks.length > 0 && {
      title: tasksEnd(tasks.length),
      detail: some(tasks, 3),
    },
  };
}

/** The same on one line: "Leaves 1 position, comes off 3 sign-ups, owes $55.00". */
export function removalSummary(impact: RemovalImpact): string {
  const { positions, events, tasks, owedCents } = impact;
  const ends = [
    positions.length > 0 && `leaves ${plural(positions.length, "position")}`,
    events.count > 0 && `comes off ${plural(events.count, "sign-up")}`,
    tasks.length > 0 && tasksEnd(tasks.length),
  ].filter((part) => part !== false);
  if (!ends.length) ends.push("No positions, upcoming sign-ups or open tasks");
  if (typeof owedCents === "number") ends.push(`owes ${money(owedCents)}`);
  const line = ends.join(", ");
  return line[0].toUpperCase() + line.slice(1);
}
