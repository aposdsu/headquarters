import { asc, gt } from "drizzle-orm";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import type { Database } from "@/server/db";
import { terms } from "@/server/db/schema";
import { listGroups, type GroupRow } from "@/server/groups";
import { loadMemberNames, type MemberName } from "@/server/members/name";
import { disabledPositions } from "@/server/position-history";
import { termForToday, termIncludingToday } from "@/server/terms";
import type { ListData } from "./types";
import { listed } from "./words";

/** The terms Groups and positions goes by. */
export async function pageTerms(db: Database) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  // One at a time: a transaction takes one query at once.
  const term = await termForToday(db);
  const running = await termIncludingToday(db);
  const [next] = await db
    .select()
    .from(terms)
    .where(gt(terms.startsOn, today))
    .orderBy(asc(terms.startsOn))
    .limit(1);
  return {
    today,
    /** The term marked current, or the one running. */
    term,
    running,
    next: next ?? null,
  };
}

export type PageTerms = Awaited<ReturnType<typeof pageTerms>>;

/**
 * The list: every group with its positions and who holds them in the term
 * shown, which is the next one while assigning it and between terms.
 */
export async function loadList(
  db: Database,
  { term, running, next }: PageTerms,
  assigning: boolean,
) {
  const shown =
    assigning && next ? next : (running ?? next ?? term ?? undefined);
  const [groups, disabled] = await Promise.all([
    listGroups(db, shown?.id ?? null),
    disabledPositions(db),
  ]);
  const names = await loadMemberNames(
    db,
    groups.flatMap((g) => g.positions.flatMap((p) => p.holderIds)),
  );
  const inOrder = (ids: string[]) =>
    ids
      .flatMap((id) => names.get(id) ?? [])
      .sort(byFirstName)
      .map((m) => m.name);
  const board = groups.find((g) => g.isExecutiveBoard);
  const list: ListData = {
    term: shown ? { id: shown.id, name: shown.name } : null,
    assigning: assigning && Boolean(next),
    next: next ? { id: next.id, name: next.name } : null,
    groups: groups.map((g) => {
      const leader = board?.positions.find((p) => p.id === g.ledBy);
      const holders = leader ? inOrder(leader.holderIds) : [];
      return {
        id: g.id,
        name: g.name,
        executive: g.isExecutiveBoard,
        ledBy: leader ? listed(holders) || leader.name : null,
        positions: g.positions.map((p) => ({
          id: p.id,
          name: p.name,
          holders: inOrder(p.holderIds),
        })),
        disabled: disabled
          .filter((p) => !p.groupDeleted && p.groupId === g.id)
          .map(({ id, name, lastHeld }) => ({ id, name, lastHeld })),
      };
    }),
    gone: disabled
      .filter((p) => p.groupDeleted)
      .map(({ id, name, lastHeld }) => ({ id, name, lastHeld })),
  };
  return { list, groups };
}

export const byFirstName = (a: MemberName, b: MemberName) =>
  a.firstName.localeCompare(b.firstName) || a.name.localeCompare(b.name);

/**
 * The position chosen when nobody has chosen one: the first in the list, or
 * while assigning, the first with nobody.
 */
export function firstPosition(groups: GroupRow[], empty: boolean) {
  const all = groups.flatMap((g) => g.positions);
  return (empty && all.find((p) => !p.holderIds.length)) || all[0];
}

/** The next position with nobody after this one, for assigning a term. */
export function nextEmpty(groups: GroupRow[], after: string, termId: string) {
  const all = groups.flatMap((g) => g.positions);
  const at = all.findIndex((p) => p.id === after);
  const found = [...all.slice(at + 1), ...all.slice(0, at)].find(
    (p) => !p.holderIds.length,
  );
  return found ? { id: found.id, name: found.name, termId } : null;
}
