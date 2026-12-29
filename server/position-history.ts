import { asc, desc, eq, isNotNull } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  endedPositionHoldings,
  groups,
  positionHolders,
  positions,
  terms,
} from "./db/schema.ts";
import { loadMemberNames, type MemberName } from "./members/name.ts";
import { listEveryEndedHolding } from "./position-holdings.ts";
import { heldEver } from "./position-removal.ts";
import { positionsThen, type PositionThen } from "./position-terms.ts";

// Who held a position in every term, and the positions that are disabled.

export type PositionTerm = Omit<PositionThen, "groupId"> & {
  termId: string;
  termName: string;
  startsOn: string;
  endsOn: string;
  /** It's a record, and changing it changes nothing today. */
  over: boolean;
  holders: MemberName[];
  /** Who was taken off it while the term ran, as far as it shows. */
  ended: (MemberName & {
    from: string | null;
    until: string;
    /** They came off because the position was disabled. */
    disabled: boolean;
  })[];
};

export type PositionHistory = {
  id: string;
  name: string;
  groupId: string;
  groupName: string;
  /** Whether holding it now makes someone an officer. */
  officers: boolean;
  disabledAt: Date | null;
  /** Someone is on record, so it can be disabled and not deleted. */
  everHeld: boolean;
  /**
   * Newest first: each term with someone on record, and unless it's disabled,
   * this term and the next.
   */
  terms: PositionTerm[];
};

/** A position with who held it in each term; null for a deleted one. */
export async function positionHistory(
  db: Database,
  positionId: string,
): Promise<PositionHistory | null> {
  const [position] = await db
    .select({
      id: positions.id,
      name: positions.name,
      groupId: positions.groupId,
      groupName: groups.name,
      officers: groups.isExecutiveBoard,
      deletedAt: positions.deletedAt,
      disabledAt: positions.disabledAt,
    })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(eq(positions.id, positionId));
  if (!position || (position.deletedAt && !position.disabledAt)) return null;
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const all = await db.select().from(terms).orderBy(desc(terms.startsOn));
  const held = await db
    .select()
    .from(positionHolders)
    .where(eq(positionHolders.positionId, positionId));
  const ended = await listEveryEndedHolding(db, positionId);
  const names = await loadMemberNames(
    db,
    [...held, ...ended].map((h) => h.memberId),
  );
  const then = await positionsThen(db, [positionId]);
  const next = all.filter((t) => t.startsOn > today).at(-1);
  const byName = (a: MemberName, b: MemberName) => a.name.localeCompare(b.name);
  const { deletedAt: _, ...now } = position;
  return {
    ...now,
    everHeld: (await heldEver(db, [positionId])).size > 0,
    terms: all.flatMap((t): PositionTerm[] => {
      const holders = held
        .filter((h) => h.termId === t.id)
        .flatMap((h) => names.get(h.memberId) ?? [])
        .sort(byName);
      const off = ended
        .filter((h) => h.termId === t.id)
        .flatMap(({ memberId, from, until, disabled }) => {
          const member = names.get(memberId);
          return member ? [{ ...member, from, until, disabled }] : [];
        });
      const over = t.endsOn < today;
      const open = !over && (t.startsOn <= today || t.id === next?.id);
      if (!holders.length && !off.length && (!open || position.disabledAt)) {
        return [];
      }
      const { name, groupName, officers } = then(positionId, t.id);
      return [
        {
          termId: t.id,
          termName: t.name,
          startsOn: t.startsOn,
          endsOn: t.endsOn,
          over,
          name,
          groupName,
          officers,
          holders,
          ended: off,
        },
      ];
    }),
  };
}

export type DisabledPosition = {
  id: string;
  name: string;
  groupId: string;
  groupName: string;
  /** Its group was deleted, so enabling it needs another. */
  groupDeleted: boolean;
  /** The last term anyone held it; null when it was only ever for a later one. */
  lastHeld: string | null;
};

/** Every disabled position, by name. */
export async function disabledPositions(
  db: Database,
): Promise<DisabledPosition[]> {
  const rows = await db
    .select({
      id: positions.id,
      name: positions.name,
      groupId: positions.groupId,
      groupName: groups.name,
      groupDeletedAt: groups.deletedAt,
    })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(isNotNull(positions.disabledAt))
    .orderBy(asc(positions.name), asc(groups.name));
  if (!rows.length) return [];
  const last = new Map<string, { name: string; startsOn: string }>();
  for (const table of [positionHolders, endedPositionHoldings]) {
    const held = await db
      .selectDistinct({
        id: table.positionId,
        name: terms.name,
        startsOn: terms.startsOn,
      })
      .from(table)
      .innerJoin(terms, eq(terms.id, table.termId))
      .innerJoin(positions, eq(positions.id, table.positionId))
      .where(isNotNull(positions.disabledAt));
    for (const { id, ...term } of held) {
      if (term.startsOn > (last.get(id)?.startsOn ?? "")) last.set(id, term);
    }
  }
  return rows.map(({ groupDeletedAt, ...p }) => ({
    ...p,
    groupDeleted: groupDeletedAt !== null,
    lastHeld: last.get(p.id)?.name ?? null,
  }));
}
