import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { heldInTerm, type HeldDates } from "../lib/held-dates.ts";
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

// When people held positions. Who holds one is only ever a row in
// position_holders, which goes the moment they're taken off. That someone was
// taken off while the term ran is history in a table of its own: always
// written, and shown only while the chapter's setting says so.

type Holding = { positionId: string; memberId: string; termId: string };

const chapterDay = async (db: Database) =>
  chapterToday((await getChapterSettings(db)).timeZone);

/**
 * Gives people positions from today, leaving anyone who already holds one as
 * they are. Someone put back the day they were taken off never stopped, so
 * they've held it since they first did and nothing says it ended.
 */
export async function giveHoldings(tx: Database, given: Holding[]) {
  if (!given.length) return;
  const today = await chapterDay(tx);
  const endedToday = await tx
    .select()
    .from(endedPositionHoldings)
    .where(
      and(
        eq(endedPositionHoldings.endedOn, today),
        inArray(
          endedPositionHoldings.memberId,
          given.map((h) => h.memberId),
        ),
      ),
    );
  const key = (h: Holding) => `${h.positionId} ${h.memberId} ${h.termId}`;
  const ended = new Map(endedToday.map((h) => [key(h), h]));
  const added = await tx
    .insert(positionHolders)
    .values(
      given.map((h) => {
        const before = ended.get(key(h));
        return { ...h, heldFrom: before ? before.heldFrom : today };
      }),
    )
    .onConflictDoNothing()
    .returning();
  const resumed = added.flatMap((h) => ended.get(key(h))?.id ?? []);
  if (resumed.length) {
    await tx
      .delete(endedPositionHoldings)
      .where(inArray(endedPositionHoldings.id, resumed));
  }
}

/**
 * Keeps when these people, just taken off their positions, held them. Only in
 * a term that's running: before it they never held it, and taking someone off
 * a term that's over corrects who held it. `byMistake` are the ones who never
 * should have been given it, which keep nothing.
 */
export async function keepEnded(
  tx: Database,
  gone: (typeof positionHolders.$inferSelect)[],
  byMistake: (h: Holding) => boolean = () => false,
) {
  const kept = gone.filter((h) => !byMistake(h));
  if (!kept.length) return;
  const today = await chapterDay(tx);
  const running = await tx
    .select({ id: terms.id })
    .from(terms)
    .where(and(lte(terms.startsOn, today), gte(terms.endsOn, today)));
  const ended = kept.filter((h) => running.some((t) => t.id === h.termId));
  if (!ended.length) return;
  await tx
    .insert(endedPositionHoldings)
    .values(ended.map((h) => ({ ...h, endedOn: today })));
}

/** Who was taken off this position while the term ran; none while the setting is off. */
export async function listEndedHoldings(
  db: Database,
  positionId: string,
  termId: string,
): Promise<({ memberId: string } & HeldDates)[]> {
  if (!(await getChapterSettings(db)).showEndedPositions) return [];
  const rows = await db
    .select({
      memberId: endedPositionHoldings.memberId,
      heldFrom: endedPositionHoldings.heldFrom,
      endedOn: endedPositionHoldings.endedOn,
      startsOn: terms.startsOn,
    })
    .from(endedPositionHoldings)
    .innerJoin(terms, eq(terms.id, endedPositionHoldings.termId))
    .where(
      and(
        eq(endedPositionHoldings.positionId, positionId),
        eq(endedPositionHoldings.termId, termId),
      ),
    )
    .orderBy(asc(endedPositionHoldings.endedOn), asc(endedPositionHoldings.id));
  return rows.flatMap((r) => {
    const held = heldInTerm(r, r.startsOn);
    return held ? [{ memberId: r.memberId, ...held }] : [];
  });
}

/** The positions a member was taken off while a term ran; none while the setting is off. */
export async function endedHoldingsOf(db: Database, memberId: string) {
  if (!(await getChapterSettings(db)).showEndedPositions) return [];
  // Positions and groups since deleted still show: they were held.
  const rows = await db
    .select({
      termId: endedPositionHoldings.termId,
      name: positions.name,
      group: groups.name,
      heldFrom: endedPositionHoldings.heldFrom,
      endedOn: endedPositionHoldings.endedOn,
      startsOn: terms.startsOn,
    })
    .from(endedPositionHoldings)
    .innerJoin(positions, eq(positions.id, endedPositionHoldings.positionId))
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .innerJoin(terms, eq(terms.id, endedPositionHoldings.termId))
    .where(eq(endedPositionHoldings.memberId, memberId))
    .orderBy(asc(groups.name), asc(positions.name));
  return rows.flatMap(({ termId, name, group, ...r }) => {
    const held = heldInTerm(r, r.startsOn);
    return held ? [{ termId, name, group, held }] : [];
  });
}
