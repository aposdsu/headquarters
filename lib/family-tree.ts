// The family tree, worked out from who is whose big. Pure, so the server and
// the browser read the same rules.
//
// A link from a big to a little is official or unofficial. A line is a member
// with no official big and everyone below them through official links; each
// line is in one family or in No family. A member's own line is the line of
// their first official big. Unofficial links are only drawn.

export type TreePerson = {
  id: string;
  name: string;
  firstName: string;
  initials: string;
  pronouns: string | null;
  photoUrl: string | null;
  /** This term's account type, such as "Active". */
  status: string | null;
  /** "Fall 2025": the term they first had an account type. */
  pnmClass: string | null;
  /** When that term started, for grouping newest first. */
  classStart: string | null;
  /** Their place among everyone: oldest PNM class first, then by first name. */
  order: number;
  /**
   * Set for someone removed from the chapter, or whose account was deleted.
   * They keep their place, so nobody's line breaks, but they aren't counted,
   * found or suggested. A removed member is there by name only; a deleted
   * account is "Former member", because deleting it took its name off the
   * tree. `profile` is whether the viewer may open theirs.
   */
  gone?: { deleted: boolean; profile: boolean };
};

export type TreeLink = { bigId: string; littleId: string; official: boolean };

export type TreeData = {
  people: TreePerson[];
  /** In the order they were made. */
  links: TreeLink[];
  /** In name order. */
  families: { id: string; name: string }[];
  /** Family id by the member who starts the line. */
  lineFamilies: Record<string, string>;
  /** Left without its families, so nothing on the page names or offers one. */
  linesOnly?: true;
};

/** "all" families, "none" (No family), or a family's id. */
export type Scope = string;

export type Line = {
  rootId: string;
  familyId: string | null;
  /** Everyone in it, the first member first. */
  memberIds: string[];
  generations: number;
};

export const lineName = (root: TreePerson) => `${root.name}'s line`;

export const familyName = (family: { name: string } | null | undefined) =>
  family ? `${family.name} family` : "No family";

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** In place of the PNM class of someone who's gone, whatever the reason. */
export const NOT_IN_CHAPTER = "Not in the chapter";

/** "Fall 2025", or that they aren't in the chapter; null with no class yet. */
export const classOrGone = (p: TreePerson) =>
  p.gone ? NOT_IN_CHAPTER : p.pnmClass;

/** "Fall 2025 PNM class", or nothing for someone with no class yet. */
export const classLabel = (p: TreePerson) =>
  p.pnmClass ? `${p.pnmClass} PNM class` : null;

/** Oldest PNM class first, then by first name. */
export const byPlace = (a: TreePerson, b: TreePerson) => a.order - b.order;

export function indexTree(data: TreeData) {
  const people = new Map(data.people.map((p) => [p.id, p]));
  const families = new Map(data.families.map((f) => [f.id, f]));
  const bigs = new Map<string, TreeLink[]>();
  const littles = new Map<string, TreeLink[]>();
  const add = (map: Map<string, TreeLink[]>, key: string, link: TreeLink) => {
    const list = map.get(key);
    if (list) list.push(link);
    else map.set(key, [link]);
  };
  for (const link of data.links) {
    if (!people.has(link.bigId) || !people.has(link.littleId)) continue;
    add(bigs, link.littleId, link);
    add(littles, link.bigId, link);
  }

  const bigsOf = (id: string) => bigs.get(id) ?? [];
  const littlesOf = (id: string) =>
    [...(littles.get(id) ?? [])].sort((a, b) =>
      byPlace(people.get(a.littleId)!, people.get(b.littleId)!),
    );
  const officialLittlesOf = (id: string) =>
    littlesOf(id)
      .filter((l) => l.official)
      .map((l) => l.littleId);
  /** The first official big, whose line the member is in. */
  const primaryBig = (id: string) =>
    bigsOf(id).find((l) => l.official)?.bigId ?? null;

  /** From the line's first member down to this one. */
  const pathTo = (id: string) => {
    const path = [id];
    for (let big = primaryBig(id); big && !path.includes(big);) {
      path.unshift(big);
      big = primaryBig(big);
    }
    return path;
  };
  const rootOf = (id: string) => pathTo(id)[0];
  const familyIdOfLine = (rootId: string) => data.lineFamilies[rootId] ?? null;
  /** A member's family is their line's. */
  const familyOf = (id: string) =>
    families.get(familyIdOfLine(rootOf(id)) ?? "") ?? null;

  function line(rootId: string): Line {
    const depth = new Map([[rootId, 1]]);
    const queue = [rootId];
    // Longest way down, so a member under two bigs sits at the lower level.
    // Saving refuses loops, so this ends.
    for (let i = 0; i < queue.length; i++) {
      const level = depth.get(queue[i])! + 1;
      for (const next of officialLittlesOf(queue[i])) {
        if ((depth.get(next) ?? 0) >= level) continue;
        depth.set(next, level);
        queue.push(next);
      }
    }
    return {
      rootId,
      familyId: familyIdOfLine(rootId),
      memberIds: [...depth.keys()],
      generations: Math.max(...depth.values()),
    };
  }

  const roots = data.people.filter((p) => !primaryBig(p.id));
  /**
   * The lines worth drawing: ones with a link or a family. Someone with
   * neither starts a line of one, which is only drawn when they're looked up.
   */
  const lines = roots
    .filter(
      (p) =>
        bigsOf(p.id).length > 0 ||
        (littles.get(p.id)?.length ?? 0) > 0 ||
        familyIdOfLine(p.id) !== null,
    )
    .sort(byPlace)
    .map((p) => line(p.id));

  /** A family's lines ("all" for every line), oldest first. */
  const linesOf = (scope: Scope) =>
    scope === "all"
      ? lines
      : lines.filter((l) => (l.familyId ?? "none") === scope);

  /** Everyone drawn in a family, a second big's little included. */
  const membersOf = (scope: Scope) => [
    ...new Set(linesOf(scope).flatMap((l) => l.memberIds)),
  ];

  /** How many of these are in the chapter. */
  const count = (ids: string[]) =>
    ids.filter((id) => !people.get(id)!.gone).length;

  /** Every family a member is drawn in, their own first. */
  const familiesOf = (id: string) => [
    ...new Set([
      familyIdOfLine(rootOf(id)),
      ...lines.filter((l) => l.memberIds.includes(id)).map((l) => l.familyId),
    ]),
  ];

  /** Whether `id` is `ancestor`'s little, little's little and so on. */
  function isBelow(id: string, ancestor: string): boolean {
    const seen = new Set<string>();
    const queue = [ancestor];
    while (queue.length) {
      for (const l of littles.get(queue.pop()!) ?? []) {
        if (l.littleId === id) return true;
        if (!seen.has(l.littleId)) {
          seen.add(l.littleId);
          queue.push(l.littleId);
        }
      }
    }
    return false;
  }

  return {
    data,
    people,
    families,
    lines,
    bigsOf,
    littlesOf,
    officialLittlesOf,
    primaryBig,
    pathTo,
    rootOf,
    familyIdOfLine,
    familyOf,
    familiesOf,
    line,
    linesOf,
    membersOf,
    count,
    isBelow,
  };
}

export type TreeIndex = ReturnType<typeof indexTree>;

// ---------------------------------------------------------------------------
// Where each card goes in the Tree view.

export const CARD_WIDTH = 136;
const SIBLING_GAP = 16;
const LEVEL_GAP = 40;
const LINE_GAP = 48;
const LINE_LABEL = 28;
const FAMILY_LABEL = 40;

export type TreeNode = {
  /** Unique in the drawing: someone with two bigs is drawn twice. */
  key: string;
  id: string;
  rootId: string;
  x: number;
  y: number;
  /** The node above, within the line. */
  parentKey: string | null;
};

export type TreeLabel = {
  key: string;
  text: string;
  kind: "family" | "line";
  x: number;
  y: number;
};

export type Drawing = {
  width: number;
  height: number;
  nodes: TreeNode[];
  labels: TreeLabel[];
  /** SVG paths for official links. */
  solid: string[];
  /** SVG paths for unofficial links. */
  dotted: string[];
};

type Branch = {
  id: string;
  width: number;
  children: Branch[];
};

/**
 * A line as a tree. Someone with two bigs in it is drawn under both, with their
 * own littles under the first official one only, so nothing is drawn twice
 * below them.
 */
function branches(index: TreeIndex, line: Line): Branch {
  const inLine = new Set(line.memberIds);
  const opened = new Set<string>();
  const grow = (id: string, parent: string | null): Branch => {
    const primary = index.primaryBig(id);
    const open =
      !opened.has(id) &&
      (parent === null || primary === parent || !inLine.has(primary ?? ""));
    if (open) opened.add(id);
    const children = open
      ? index.officialLittlesOf(id).map((little) => grow(little, id))
      : [];
    const width = Math.max(
      CARD_WIDTH,
      children.reduce((sum, c) => sum + c.width, 0) +
        SIBLING_GAP * Math.max(0, children.length - 1),
    );
    return { id, width, children };
  };
  return grow(line.rootId, null);
}

/**
 * Lays out a family's lines side by side, each under its name. "all" stacks the
 * families in name order, No family last. `include` adds someone's line when it
 * isn't otherwise drawn.
 */
export function drawTree(
  index: TreeIndex,
  scope: Scope,
  cardHeight: number,
  include?: string | null,
): Drawing {
  let lines = index.linesOf(scope);
  if (include && index.people.has(include)) {
    const root = index.rootOf(include);
    const inScope =
      scope === "all" || (index.familyIdOfLine(root) ?? "none") === scope;
    if (inScope && !lines.some((l) => l.rootId === root)) {
      lines = [...lines, index.line(root)];
    }
  }
  const sections =
    scope === "all"
      ? [...index.data.families.map((f) => f.id), null]
          .map((id) => ({
            id,
            lines: lines.filter((l) => l.familyId === id),
          }))
          .filter((s) => s.lines.length > 0)
      : [{ id: undefined, lines }];

  const nodes: TreeNode[] = [];
  const labels: TreeLabel[] = [];
  const solid: string[] = [];
  let width = 0;
  let top = 0;

  for (const section of sections) {
    if (section.id !== undefined) {
      const family = section.id ? index.families.get(section.id) : null;
      labels.push({
        key: `family-${section.id ?? "none"}`,
        text: familyName(family),
        kind: "family",
        x: 0,
        y: top,
      });
      top += FAMILY_LABEL;
    }
    let left = 0;
    let bottom = top;
    for (const line of section.lines) {
      const tree = branches(index, line);
      labels.push({
        key: `line-${line.rootId}`,
        text: lineName(index.people.get(line.rootId)!),
        kind: "line",
        x: left,
        y: top,
      });
      const place = (
        branch: Branch,
        x: number,
        y: number,
        parentKey: string | null,
      ): TreeNode => {
        const key = `${parentKey ?? line.rootId}/${branch.id}`;
        const inner =
          branch.children.reduce((sum, c) => sum + c.width, 0) +
          SIBLING_GAP * Math.max(0, branch.children.length - 1);
        const node: TreeNode = {
          key,
          id: branch.id,
          rootId: line.rootId,
          x: x + (branch.width - CARD_WIDTH) / 2,
          y,
          parentKey,
        };
        nodes.push(node);
        bottom = Math.max(bottom, y + cardHeight);
        let childLeft = x + (branch.width - inner) / 2;
        const children = branch.children.map((child) => {
          const placed = place(
            child,
            childLeft,
            y + cardHeight + LEVEL_GAP,
            key,
          );
          childLeft += child.width + SIBLING_GAP;
          return placed;
        });
        if (children.length) {
          // Over the middle of its first and last little.
          node.x = (children[0].x + children[children.length - 1].x) / 2;
          const fromX = node.x + CARD_WIDTH / 2;
          const fromY = y + cardHeight;
          for (const child of children) {
            solid.push(
              `M ${fromX} ${fromY} V ${fromY + LEVEL_GAP / 2} H ${child.x + CARD_WIDTH / 2} V ${child.y}`,
            );
          }
        }
        return node;
      };
      place(tree, left, top + LINE_LABEL, null);
      left += tree.width + LINE_GAP;
    }
    width = Math.max(width, left - LINE_GAP);
    top = bottom + LINE_GAP;
  }

  const dotted: string[] = [];
  for (const link of index.data.links) {
    if (link.official) continue;
    const from = nodes.find((n) => n.id === link.bigId);
    if (!from) continue;
    for (const to of nodes.filter((n) => n.id === link.littleId)) {
      // Clear of the solid lines, which run from the middle of each card.
      const x1 = from.x + CARD_WIDTH / 2 - 24;
      const y1 = from.y + cardHeight;
      const x2 = to.x + CARD_WIDTH / 2 + 24;
      const y2 = to.y;
      dotted.push(
        y2 - y1 === LEVEL_GAP
          ? `M ${x1} ${y1} V ${y2 - LEVEL_GAP / 2 + 8} H ${x2} V ${y2}`
          : `M ${x1} ${y1} C ${x1} ${y1 + LEVEL_GAP * 2} ${x2} ${y2 - LEVEL_GAP * 2} ${x2} ${y2}`,
      );
    }
  }

  return {
    width: Math.max(0, width),
    height: Math.max(0, top - LINE_GAP),
    nodes,
    labels,
    solid,
    dotted,
  };
}
