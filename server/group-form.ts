import { and, asc, eq } from "drizzle-orm";
import { namesLine } from "../lib/names-line.ts";
import type { Database } from "./db/index.ts";
import { grants, roles } from "./db/schema.ts";
import { leaderChange, type GroupRow, type Leading } from "./groups.ts";
import { loadMemberNames } from "./members/name.ts";

// What the screens that change who leads a group, or which group is the
// executive board, show before they save.

/** Who the changes are, by name. */
export type StartStop = { start: string[]; stop: string[] };

export type LeaderChoices = {
  /** The executive board's name; null while no group is marked. */
  boardName: string | null;
  /** The board's positions, any of which can lead. */
  options: { id: string; name: string }[];
  /** Who leads the group now. */
  current: string | null;
  /** By the chosen position's id, or "" for nobody. */
  changes: Record<string, StartStop>;
  /** The roles given to the group this term. */
  roles: string[];
};

/** The groups that lose their leader when the executive board changes. */
export type LostLeaders = {
  /** "Service Committee, led by VP Service: Priya Raman". */
  lines: string[];
  /** Who stops being part of the new board, when it had a leader of its own. */
  stops: string[];
};

async function namer(db: Database, ids: string[]) {
  const names = await loadMemberNames(db, [...new Set(ids)]);
  return (of: string[]) =>
    of
      .flatMap((id) => names.get(id)?.name ?? [])
      .sort((a, b) => a.localeCompare(b));
}

export async function leaderChoices(
  db: Database,
  groups: GroupRow[],
  leading: Leading,
  termId: string | null,
  groupId: string | null,
): Promise<LeaderChoices> {
  const board = groups.find((g) => g.isExecutiveBoard);
  const options = board?.positions.map(({ id, name }) => ({ id, name })) ?? [];
  const changes = groupId
    ? ["", ...options.map((o) => o.id)].map((id) => ({
        id,
        ...leaderChange(leading, groupId, id || null),
      }))
    : [];
  const nameOf = await namer(
    db,
    changes.flatMap((c) => [...c.startIds, ...c.stopIds]),
  );
  const given =
    groupId && termId
      ? await db
          .select({ name: roles.name })
          .from(grants)
          .innerJoin(roles, eq(roles.id, grants.roleId))
          .where(and(eq(grants.groupId, groupId), eq(grants.termId, termId)))
          .orderBy(asc(roles.name))
      : [];
  return {
    boardName: board?.name ?? null,
    options,
    current: (groupId && leading.leaders.get(groupId)) || null,
    changes: Object.fromEntries(
      changes.map((c) => [
        c.id,
        { start: nameOf(c.startIds), stop: nameOf(c.stopIds) },
      ]),
    ),
    roles: given.map((r) => r.name),
  };
}

/** What marking this group, or a new one, as the executive board clears. */
export async function lostLeaders(
  db: Database,
  groups: GroupRow[],
  leading: Leading,
  boardId: string | null,
): Promise<LostLeaders> {
  const positions = groups.flatMap((g) => g.positions);
  const lost = groups.flatMap((g) => {
    const positionId = leading.leaders.get(g.id);
    const position = positions.find((p) => p.id === positionId);
    return g.id !== boardId && position
      ? [{ group: g.name, position, ids: leading.holders(position.id) }]
      : [];
  });
  const own = boardId ? leaderChange(leading, boardId, null).stopIds : [];
  const nameOf = await namer(db, [...own, ...lost.flatMap((l) => l.ids)]);
  return {
    lines: lost.map(
      (l) =>
        `${l.group}, led by ${l.position.name}: ${namesLine(nameOf(l.ids)) || "no one this term"}`,
    ),
    stops: nameOf(own),
  };
}
