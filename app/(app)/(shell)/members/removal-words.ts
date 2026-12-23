import { plural } from "@/lib/family-tree";
import { money } from "@/lib/money";
import type { KeptCalendars } from "@/server/members/addresses";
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

/**
 * Why emails of theirs keep their calendars, and where to change it: before
 * they're removed, for someone who isn't yet.
 */
export function keepsCalendarsLine(
  { emails, why }: KeptCalendars,
  { removed = false } = {},
) {
  if (!emails) return null;
  return {
    title:
      emails === 1
        ? "One of their emails keeps its Google calendars"
        : `${emails} of their emails keep their Google calendars`,
    detail: [
      ...why.map((k) =>
        k.as === "contact"
          ? // Placeholder copy, not yet worded by the designer.
            "It's also the chapter's contact address. Whoever looks after HQ's hosting can change it."
          : k.as === "advisor"
            ? "It's also the advisor's address. The system admin can change it."
            : `It's also ${k.name}'s account. Change it on that position's page.`,
      ),
      // Placeholder copy, not yet worded by the designer.
      ...(removed ? [] : ["Do that before you remove them."]),
    ].join(" "),
  };
}
