import { namesLine } from "../lib/names-line.ts";
import type { Database } from "./db/index.ts";
import { leaderChange, type GroupRow, type Leading } from "./groups.ts";
import { loadNamesOrFormer } from "./members/name.ts";

// What a screen that changes which group is the executive board shows before
// it saves.

/** Who the changes are, by name. */
export type StartStop = { start: string[]; stop: string[] };

/** The groups that lose their leader when the executive board changes. */
export type LostLeaders = {
  /** "Service Committee, led by VP Service: Priya Raman". */
  lines: string[];
  /** Who stops being part of the new board, when it had a leader of its own. */
  stops: string[];
};

async function namer(db: Database, ids: string[]) {
  const names = await loadNamesOrFormer(db, [...new Set(ids)]);
  return (of: string[]) =>
    of
      .flatMap((id) => names.get(id)?.name ?? [])
      .sort((a, b) => a.localeCompare(b));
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
