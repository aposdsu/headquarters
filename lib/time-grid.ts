// Where Day and Week draw events that overlap. Every event stays on the grid,
// however many there are, so clashes show.

/** Events starting closer together than this share the width side by side. */
const TOGETHER = 45;

export type Timed = {
  /** Minutes from midnight. */
  start: number;
  end: number;
};

export type Placed<T> = {
  item: T;
  /** How many indents it's drawn in from the day's left edge. */
  level: number;
  /** Its place among the events it shares the width with, and how many share. */
  column: number;
  columns: number;
  /** When a later event starts covering it, or null when none does. */
  coveredAt: number | null;
};

/** Events that share the width, drawn from the same indent. */
type Group = { level: number; columns: number };

/**
 * Places one day's events. Those starting within 45 minutes of one they
 * overlap share the width with it, in start order, the longer first when they
 * start together. A later one is indented and drawn on top, and one later
 * still indents again, up to `deepest`; past that it shares the width with the
 * deepest one it overlaps.
 */
export function placeOverlaps<T extends Timed>(
  items: T[],
  deepest: number,
): Placed<T>[] {
  const placed: (Placed<T> & { group: Group })[] = [];
  const inOrder = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  for (const item of inOrder) {
    const under = placed.filter((p) => p.item.end > item.start);
    const beside = under.filter((p) => item.start - p.item.start < TOGETHER);
    const deepestOf = (list: typeof placed) =>
      list.reduce((a, b) => (b.level > a.level ? b : a));
    let group: Group;
    if (!under.length) group = { level: 0, columns: 1 };
    else if (beside.length) group = deepestOf(beside).group;
    else {
      const top = deepestOf(under);
      group =
        top.level < deepest ? { level: top.level + 1, columns: 1 } : top.group;
    }
    const taken = under.filter((p) => p.group === group).map((p) => p.column);
    let column = 0;
    while (taken.includes(column)) column++;
    group.columns = Math.max(group.columns, column + 1);
    for (const p of under) {
      if (p.level < group.level) p.coveredAt ??= item.start;
    }
    placed.push({
      item,
      group,
      level: group.level,
      column,
      columns: 1,
      coveredAt: null,
    });
  }
  // A group's width is known once every event in it is placed.
  return placed.map(({ group, ...p }) => ({ ...p, columns: group.columns }));
}

/**
 * The least width of a day, in pixels, that gives each event drawn in it at
 * least `least`: its indent, the events side by side with 2px around each, and
 * the day's own 1px line.
 */
export const leastWidth = (
  placed: { level: number; columns: number }[],
  indent: number,
  least: number,
) =>
  Math.max(
    0,
    ...placed.map((p) => p.level * indent + p.columns * (least + 2) + 3),
  );

/** How many indents fit while an event keeps at least half the day's width. */
export const deepestIndent = (width: number, indent: number) =>
  // An event also keeps 2px clear of each edge of the day.
  Math.max(0, Math.floor((width / 2 - 4) / indent));
