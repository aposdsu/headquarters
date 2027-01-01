import type { Database } from "../db/index.ts";
import { requirementTerms, termStarts, terms } from "../db/schema.ts";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import type { Carrying } from "../permissions/check.ts";
import { switchedOn, termToCopy, waitingToStart } from "../term-source.ts";
import { chapterToday } from "../chapter-time.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { memberName } from "../members/name.ts";
import {
  type Named,
  keyOf,
  loadChoices,
  startsTicked,
} from "./carry-choices.ts";
import { decideGrants, decideHolders } from "./carry-holders.ts";
import { canCopy } from "./copy-eligibility.ts";

/**
 * Every tick someone can change for a term, by what it's for: how it starts,
 * and how it stands with the choices saved so far.
 */
export async function startingTicks(
  db: Database,
  termId: string,
  from: Named,
): Promise<Map<string, { starts: boolean; carry: boolean }>> {
  const [term] = await db.select().from(terms).where(eq(terms.id, termId));
  const choices = await loadChoices(db, termId);
  const holders = await decideHolders(db, term, from, choices);
  const given = (await decideGrants(db, term, from, choices)).filter(
    (g) => !g.already,
  );
  const had = await db
    .select({ requirementId: requirementTerms.requirementId })
    .from(requirementTerms)
    .where(eq(requirementTerms.termId, from.id));
  return new Map(
    [
      ...holders.map((h) => ({ ...h, key: keyOf(h) })),
      ...given.map((g) => ({ ...g, key: keyOf({ grantId: g.grant.id }) })),
      ...had.map((r) => {
        const starts = startsTicked.requirement();
        return { key: keyOf(r), starts, carry: choices(r) ?? starts };
      }),
    ].map(({ key, starts, carry }) => [key!, { starts, carry }]),
  );
}

/**
 * What will carry over to each of these terms that HQ is still to start, with
 * the choices saved so far: nothing for the rest, or while it isn't starting
 * terms by itself.
 */
export async function whatWillCarry(
  db: Database,
  termIds: readonly string[],
): Promise<Carrying[]> {
  if (!termIds.length || !(await switchedOn(db))) return [];
  const waiting = await db
    .select({ term: terms })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(and(waitingToStart, inArray(terms.id, [...termIds])));
  const from = await termToCopy(db);
  const carrying: Carrying[] = [];
  for (const { term } of waiting) {
    if (!canCopy(term.id, from)) continue;
    const choices = await loadChoices(db, term.id);
    const holders = await decideHolders(db, term, from, choices);
    const given = await decideGrants(db, term, from, choices);
    carrying.push({
      to: term.id,
      from: from.id,
      holders: new Set(
        holders.flatMap((h) =>
          h.carry ? `${h.positionId} ${h.memberId}` : [],
        ),
      ),
      grantIds: new Set(
        given.flatMap((g) => (g.carry && !g.already ? g.grant.id : [])),
      ),
    });
  }
  return carrying;
}

/**
 * Who carries on in each position nobody has been named for in a term HQ is
 * still to start: their names, or none when everyone was unticked. A position
 * nobody held, or one that's been handed over, is left out.
 */
export async function whoCarriesOn(
  db: Database,
  termId: string,
): Promise<Record<string, string[]>> {
  if (!(await switchedOn(db))) return {};
  const [row] = await db
    .select({ term: terms })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(and(waitingToStart, eq(terms.id, termId)));
  const from = await termToCopy(db);
  if (!row || !canCopy(termId, from)) return {};
  // Who has it by then depends on the term still to come first.
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [sooner] = await db
    .select({ id: terms.id })
    .from(terms)
    .where(
      and(gt(terms.startsOn, today), lt(terms.startsOn, row.term.startsOn)),
    )
    .limit(1);
  if (sooner) return {};
  const names: Record<string, string[]> = {};
  const decided = await decideHolders(
    db,
    row.term,
    from,
    await loadChoices(db, termId),
  );
  for (const h of decided) {
    names[h.positionId] ??= [];
    if (h.carry) names[h.positionId]!.push(memberName(h.member));
  }
  return names;
}
