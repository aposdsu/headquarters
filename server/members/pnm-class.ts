import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import {
  memberAccountTypes,
  members,
  pnmClassCorrections,
  terms,
} from "../db/schema.ts";
import { allIn } from "../in-turn.ts";

// A PNM class is a term's name ("Fall 2025"). One imported from APOonline is
// kept as written, so it can name a term HQ doesn't have.

// Roughly when each season's term starts, to place a class with no term.
const SEASONS = { spring: "01", summer: "06", fall: "08", winter: "12" };

/**
 * The date to order a class by: its term's start, or the season and year it
 * names. Null when it names neither.
 */
export function classStart(
  name: string,
  termStarts: Map<string, string>,
): string | null {
  const known = termStarts.get(name);
  if (known) return known;
  const named = /^(spring|summer|fall|winter)\s+(\d{4})$/i.exec(name.trim());
  if (!named) return null;
  const month = SEASONS[named[1].toLowerCase() as keyof typeof SEASONS];
  return `${named[2]}-${month}-01`;
}

/**
 * The classes given to these members rather than worked out from their terms,
 * by member: an officer's correction (null for no class at all), or else the
 * one imported for them. Whoever isn't in it has the one HQ works out.
 */
export async function givenPnmClasses(
  db: Database,
  memberIds: string[],
  { corrections = true }: { corrections?: boolean } = {},
): Promise<Map<string, string | null>> {
  if (!memberIds.length) return new Map();
  const [imported, corrected] = await allIn(db, [
    async () =>
      db
        .select({ id: members.id, pnmClass: members.importedPnmClass })
        .from(members)
        .where(
          and(
            inArray(members.id, memberIds),
            isNotNull(members.importedPnmClass),
          ),
        ),
    async () =>
      corrections
        ? db
            .select({ id: pnmClassCorrections.memberId, pnmClass: terms.name })
            .from(pnmClassCorrections)
            .leftJoin(terms, eq(terms.id, pnmClassCorrections.termId))
            .where(inArray(pnmClassCorrections.memberId, memberIds))
        : [],
  ]);
  return new Map([...imported, ...corrected].map((m) => [m.id, m.pnmClass]));
}

/**
 * Each member's PNM class, by member: the one given to them, or else the first
 * term they had an account type in. Someone with neither isn't in it.
 */
export async function pnmClasses(
  db: Database,
  memberIds: string[],
  /** What HQ would say without an officer's correction. */
  { corrections = true }: { corrections?: boolean } = {},
): Promise<Map<string, string | null>> {
  if (!memberIds.length) return new Map();
  const [first, given] = await allIn(db, [
    async () =>
      db
        .selectDistinctOn([memberAccountTypes.memberId], {
          id: memberAccountTypes.memberId,
          name: terms.name,
        })
        .from(memberAccountTypes)
        .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
        .where(inArray(memberAccountTypes.memberId, memberIds))
        .orderBy(asc(memberAccountTypes.memberId), asc(terms.startsOn)),
    async () => givenPnmClasses(db, memberIds, { corrections }),
  ]);
  return new Map([
    ...first.map((f): [string, string] => [f.id, f.name]),
    ...given,
  ]);
}

/** One member's class as an officer correcting it sees it. */
export async function loadPnmClassChoice(db: Database, memberId: string) {
  const [[correction], workedOut] = await allIn(db, [
    async () =>
      db
        .select({ termId: pnmClassCorrections.termId })
        .from(pnmClassCorrections)
        .where(eq(pnmClassCorrections.memberId, memberId)),
    async () => pnmClasses(db, [memberId], { corrections: false }),
  ]);
  return {
    /** Null when nobody has corrected it; `termId` null for no class. */
    correction: correction ?? null,
    workedOut: workedOut.get(memberId) ?? null,
  };
}
