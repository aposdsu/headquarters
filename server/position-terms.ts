import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { groups, positions, positionTerms, terms } from "./db/schema.ts";

// What each position was in each term. A term that's over keeps the name, the
// group and whether its holders were officers; the current term and later ones
// have what the position is now. Anything about to change one of those calls
// `keepPastTerms` first, and anything that lists who held what in a past term
// reads it here.

export type PositionThen = {
  name: string;
  groupId: string;
  groupName: string;
  /** Whether holding it made someone an officer. */
  officers: boolean;
};

type Then = (positionId: string, termId: string) => PositionThen;

const key = (positionId: string, termId: string) => `${positionId} ${termId}`;

/** What each position was in each term, or for only these positions. */
export async function positionsThen(
  db: Database,
  positionIds?: string[],
): Promise<Then> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  // One after another: inside a transaction they share one connection.
  const now = await db
    .select({
      id: positions.id,
      name: positions.name,
      groupId: positions.groupId,
      groupName: groups.name,
      officers: groups.isExecutiveBoard,
    })
    .from(positions)
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(positionIds && inArray(positions.id, positionIds));
  const over = await db
    .select({ id: terms.id })
    .from(terms)
    .where(lt(terms.endsOn, today))
    .orderBy(terms.startsOn);
  const kept = new Map(
    (
      await db
        .select()
        .from(positionTerms)
        .where(positionIds && inArray(positionTerms.positionId, positionIds))
    ).map(({ positionId, termId, ...then }) => [key(positionId, termId), then]),
  );
  const current = new Map(now.map(({ id, ...then }) => [id, then]));
  const place = new Map(over.map((t, i) => [t.id, i]));
  return (positionId, termId) => {
    const from = place.get(termId);
    if (from !== undefined) {
      for (const term of over.slice(from)) {
        const then = kept.get(key(positionId, term.id));
        if (then) return then;
      }
    }
    return current.get(positionId)!;
  };
}

/**
 * Keeps what these positions were in every term that's over, for terms that
 * haven't kept it yet. Call it before changing a position's name or group, a
 * group's name, or which group is the executive board.
 */
export async function keepPastTerms(tx: Database, positionIds: string[]) {
  if (!positionIds.length) return;
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const then = await positionsThen(tx, positionIds);
  const all = await tx.select().from(terms);
  const rows = positionIds.flatMap((positionId) =>
    all
      .filter((t) => t.endsOn < today)
      .map((t) => ({ positionId, termId: t.id, ...then(positionId, t.id) })),
  );
  if (rows.length) {
    await tx.insert(positionTerms).values(rows).onConflictDoNothing();
  }
  // A term whose dates were changed so that it isn't over any more gets this
  // change with the others, whatever it kept.
  const open = all.filter((t) => t.endsOn >= today).map((t) => t.id);
  if (open.length) {
    await tx
      .delete(positionTerms)
      .where(
        and(
          inArray(positionTerms.positionId, positionIds),
          inArray(positionTerms.termId, open),
        ),
      );
  }
}

/** The same for every position in these groups, disabled ones too. */
export async function keepPastTermsOf(tx: Database, groupIds: string[]) {
  if (!groupIds.length) return;
  const inThem = await tx
    .select({ id: positions.id })
    .from(positions)
    .where(inArray(positions.groupId, groupIds));
  await keepPastTerms(
    tx,
    inThem.map((p) => p.id),
  );
}

/** The terms that aren't over: the one that includes today, and later ones. */
export async function openTerms(db: Database) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  return db
    .select()
    .from(terms)
    .where(gte(terms.endsOn, today))
    .orderBy(terms.startsOn);
}
