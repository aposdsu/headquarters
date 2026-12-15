import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { accountTypes, memberAccountTypes, terms } from "./db/schema.ts";

// The chapter's account types (Chapter settings › Account types, #49): their
// order, what each builds on, and how many members have each this term.

export type AccountTypeRow = {
  id: string;
  name: string;
  pluralName: string;
  buildsOnId: string | null;
  buildsOnName: string | null;
  /** Members who have this account type this term. */
  memberCount: number;
};

/**
 * "This term": the term whose dates include today in the chapter's time zone
 * (what the permission check reads) or the one marked current.
 */
async function thisTerm(db: Database) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  return or(
    and(lte(terms.startsOn, today), gte(terms.endsOn, today)),
    eq(terms.isCurrent, true),
  );
}

/** How many members have each account type this term, by account type id. */
export async function memberCounts(db: Database): Promise<Map<string, number>> {
  const rows = await db
    .select({
      id: memberAccountTypes.accountTypeId,
      count:
        sql<number>`count(distinct ${memberAccountTypes.memberId})`.mapWith(
          Number,
        ),
    })
    .from(memberAccountTypes)
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .where(await thisTerm(db))
    .groupBy(memberAccountTypes.accountTypeId);
  return new Map(rows.map((r) => [r.id, r.count]));
}

/** The chapter's account types in their order, deleted ones left out. */
export async function listAccountTypes(
  db: Database,
): Promise<AccountTypeRow[]> {
  const [types, counts] = await Promise.all([
    db
      .select({
        id: accountTypes.id,
        name: accountTypes.name,
        pluralName: accountTypes.pluralName,
        buildsOnId: accountTypes.buildsOnId,
      })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt))
      .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name)),
    memberCounts(db),
  ]);
  const names = new Map(types.map((t) => [t.id, t.name]));
  return types.map((t) => ({
    ...t,
    buildsOnName: t.buildsOnId ? (names.get(t.buildsOnId) ?? null) : null,
    memberCount: counts.get(t.id) ?? 0,
  }));
}

export async function getAccountType(
  db: Database,
  id: string,
): Promise<AccountTypeRow | null> {
  return (await listAccountTypes(db)).find((t) => t.id === id) ?? null;
}

/**
 * The types an account type builds on, nearest first ("Also gets roles given
 * to Potential New Member and Associate"). Stops if it meets a loop.
 */
export function builtOnChain(
  types: { id: string; name: string; buildsOnId: string | null }[],
  id: string,
): string[] {
  const byId = new Map(types.map((t) => [t.id, t]));
  const seen = new Set([id]);
  const names: string[] = [];
  for (let next = byId.get(id)?.buildsOnId; next;) {
    const type = byId.get(next);
    if (!type || seen.has(next)) break;
    seen.add(next);
    names.push(type.name);
    next = type.buildsOnId;
  }
  return names;
}

/**
 * Why an account type can't be deleted, in the words DESIGN.md gives, or null
 * when it can: members have it this term, or another type builds on it.
 */
export function deleteRefusal(
  type: { id: string; name: string; memberCount: number },
  types: { id: string; name: string; buildsOnId: string | null }[],
): string | null {
  const builder = types.find((t) => t.buildsOnId === type.id);
  if (builder) {
    return `${builder.name} builds on ${type.name}. Change ${builder.name} first.`;
  }
  if (type.memberCount > 0) {
    const n = type.memberCount;
    return `${n} ${n === 1 ? "member has" : "members have"} it this term. Give them another account type first.`;
  }
  return null;
}
