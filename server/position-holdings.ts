import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { heldInTerm, type HeldDates } from "../lib/held-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  endedPositionHoldings,
  groups,
  positionHolders,
  positions,
  positionTransitions,
  terms,
} from "./db/schema.ts";

// When people held positions. Who holds one is only ever a row in
// position_holders, which goes the moment they're taken off. That someone was
// taken off while the term ran is history in a table of its own: always
// written, and shown only while the chapter's setting says so.

type Holding = { positionId: string; memberId: string; termId: string };

/**
 * What taking someone off a position today would keep: the term they had it
 * in, the last day they did, and `since` when they only got it partway. Null
 * when there's nothing to keep.
 *
 * A running term's holders had it until today, or until the hand-over when one
 * finished earlier and they aren't staying on. Next term's holders have had it
 * only since a finished hand-over, in the term running then. `gone` are rows
 * just deleted, which still say who was staying.
 */
async function stretches(
  db: Database,
  holdings: Holding[],
  gone: Holding[] = [],
) {
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const ids = [...new Set(holdings.map((h) => h.positionId))];
  const allTerms = await db
    .select({ id: terms.id, startsOn: terms.startsOn, endsOn: terms.endsOn })
    .from(terms);
  const handOvers = await db
    .select({
      positionId: positionTransitions.positionId,
      fromTermId: positionTransitions.fromTermId,
      toTermId: positionTransitions.toTermId,
      completedAt: positionTransitions.completedAt,
    })
    .from(positionTransitions)
    .where(
      and(
        inArray(positionTransitions.positionId, ids),
        isNotNull(positionTransitions.completedAt),
      ),
    );
  const held: Holding[] = handOvers.length
    ? [
        ...gone,
        ...(await db
          .select()
          .from(positionHolders)
          .where(inArray(positionHolders.positionId, ids))),
      ]
    : [];
  const holds = (h: Holding, termId: string) =>
    held.some(
      (o) =>
        o.positionId === h.positionId &&
        o.memberId === h.memberId &&
        o.termId === termId,
    );
  const day = (at: Date) => formatChapterTime(at, timeZone, "yyyy-MM-dd");
  return (h: Holding) => {
    const term = allTerms.find((t) => t.id === h.termId);
    if (!term) return null;
    const of = handOvers.filter((o) => o.positionId === h.positionId);
    if (term.startsOn <= today && term.endsOn >= today) {
      const out = of.find((o) => o.fromTermId === term.id);
      const until =
        out && !holds(h, out.toTermId) ? day(out.completedAt!) : today;
      return { termId: term.id, since: null, until };
    }
    const into = of.find((o) => o.toTermId === term.id);
    if (!into || term.startsOn <= today || holds(h, into.fromTermId)) {
      return null;
    }
    const from = allTerms.find((t) => t.id === into.fromTermId)!;
    return {
      termId: from.id,
      since: day(into.completedAt!),
      // Nobody has it between the terms.
      until: today < from.endsOn ? today : from.endsOn,
    };
  };
}

/**
 * Gives people positions from today, leaving anyone who already holds one as
 * they are. Someone put back where taking them off would leave the same record
 * never stopped, so they've held it since they first did and nothing says it
 * ended.
 */
export async function giveHoldings(tx: Database, given: Holding[]) {
  if (!given.length) return;
  const stretch = await stretches(tx, given);
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const past = await tx
    .select()
    .from(endedPositionHoldings)
    .where(
      inArray(
        endedPositionHoldings.memberId,
        given.map((h) => h.memberId),
      ),
    );
  const before = (h: Holding) => {
    const now = stretch(h);
    return (
      now &&
      past.find(
        (p) =>
          p.positionId === h.positionId &&
          p.memberId === h.memberId &&
          p.termId === now.termId &&
          p.endedOn === now.until,
      )
    );
  };
  const added = await tx
    .insert(positionHolders)
    .values(
      given.map((h) => {
        const ended = before(h);
        return { ...h, heldFrom: ended ? ended.heldFrom : today };
      }),
    )
    .onConflictDoNothing()
    .returning();
  const resumed = added.flatMap((h) => before(h)?.id ?? []);
  if (resumed.length) {
    await tx
      .delete(endedPositionHoldings)
      .where(inArray(endedPositionHoldings.id, resumed));
  }
}

/**
 * Keeps when these people, just taken off their positions, held them. Nothing
 * for a term they never had it in, and taking someone off a term that's over
 * corrects who held it. `byMistake` are the ones who never should have been
 * given it, which keep nothing.
 */
export async function keepEnded(
  tx: Database,
  gone: (typeof positionHolders.$inferSelect)[],
  byMistake: (h: Holding) => boolean = () => false,
) {
  const kept = gone.filter((h) => !byMistake(h));
  if (!kept.length) return;
  const stretch = await stretches(tx, kept, gone);
  const ended = kept.flatMap((h) => {
    const s = stretch(h);
    if (!s) return [];
    const heldFrom =
      s.since && !(h.heldFrom && h.heldFrom > s.since) ? s.since : h.heldFrom;
    // Given it only after the hand-over, so they never had it.
    if (heldFrom && heldFrom > s.until) return [];
    const { positionId, memberId } = h;
    return [
      { positionId, memberId, termId: s.termId, heldFrom, endedOn: s.until },
    ];
  });
  if (ended.length) await tx.insert(endedPositionHoldings).values(ended);
}

/** Deletes the record that someone held a position until a day. False when there's none. */
export async function deleteEnded(
  tx: Database,
  { positionId, memberId, termId, until }: Holding & { until: string },
) {
  const gone = await tx
    .delete(endedPositionHoldings)
    .where(
      and(
        eq(endedPositionHoldings.positionId, positionId),
        eq(endedPositionHoldings.memberId, memberId),
        eq(endedPositionHoldings.termId, termId),
        eq(endedPositionHoldings.endedOn, until),
      ),
    )
    .returning({ id: endedPositionHoldings.id });
  return gone.length > 0;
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
