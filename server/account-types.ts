import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  featureSwitchAudience,
  featureSwitches,
  grants,
  memberAccountTypes,
  members,
  roles,
} from "./db/schema.ts";
import { FEATURES } from "./features/list.ts";
import { termForToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

// The chapter's account types (Chapter settings › Account types): their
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
 * How many members have each account type in a term, by account type id: this
 * term when left out. One term only, since someone can have one type this term
 * and another next term, and would count under both. Members removed from the
 * chapter aren't counted, as they aren't on the Members list.
 */
export async function memberCounts(
  db: Database,
  termId?: string,
): Promise<Map<string, number>> {
  const term = termId ?? (await termForToday(db))?.id;
  if (!term) return new Map();
  const rows = await db
    .select({ id: memberAccountTypes.accountTypeId, count: count() })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .where(and(eq(memberAccountTypes.termId, term), isNull(members.removedAt)))
    .groupBy(memberAccountTypes.accountTypeId);
  return new Map(rows.map((r) => [r.id, r.count]));
}

/** The chapter's account types in their order, deleted ones left out. */
export async function listAccountTypes(
  db: Database,
): Promise<AccountTypeRow[]> {
  const [types, counts] = await allIn(db, [
    async () =>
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
    async () => memberCounts(db),
  ]);
  const names = new Map(types.map((t) => [t.id, t.name]));
  return types.map((t) => ({
    ...t,
    buildsOnName: t.buildsOnId ? (names.get(t.buildsOnId) ?? null) : null,
    memberCount: counts.get(t.id) ?? 0,
  }));
}

/** What was given to an account type, by name: deleting the type takes it away. */
export type GivenToType = { roles: string[]; switches: string[] };

/**
 * What each account type was given, by its id; one given nothing is left out.
 * A role given to it in several terms is named once, and only switches that go
 * by who was chosen: one that's off or on for everyone doesn't change.
 */
export async function givenToAccountTypes(
  db: Database,
): Promise<Record<string, GivenToType>> {
  const [given, switched] = await allIn(db, [
    async () =>
      db
        .selectDistinct({ id: grants.accountTypeId, name: roles.name })
        .from(grants)
        .innerJoin(roles, eq(roles.id, grants.roleId))
        .where(isNotNull(grants.accountTypeId))
        .orderBy(asc(roles.name)),
    async () =>
      db
        .select({
          id: featureSwitchAudience.accountTypeId,
          name: featureSwitchAudience.switchName,
        })
        .from(featureSwitchAudience)
        .innerJoin(
          featureSwitches,
          eq(featureSwitches.name, featureSwitchAudience.switchName),
        )
        .where(
          and(
            isNotNull(featureSwitchAudience.accountTypeId),
            eq(featureSwitches.state, "some"),
          ),
        ),
  ]);
  const all: Record<string, GivenToType> = {};
  const of = (id: string | null) => (all[id!] ??= { roles: [], switches: [] });
  for (const { id, name } of given) of(id).roles.push(name);
  for (const { name, label } of FEATURES) {
    for (const s of switched)
      if (s.name === name) of(s.id).switches.push(label);
  }
  for (const { switches } of Object.values(all)) {
    switches.sort((a, b) => a.localeCompare(b));
  }
  return all;
}

export async function getAccountType(
  db: Database,
  id: string,
): Promise<AccountTypeRow | null> {
  return (await listAccountTypes(db)).find((t) => t.id === id) ?? null;
}

/**
 * The types an account type builds on, nearest first ("Also gets everything
 * set for Active and Potential New Member"). Stops if it meets a loop.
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
 * Why an account type can't be deleted, in words for the member, or null
 * when it can: members have it this term (or `when`), or another type builds
 * on it.
 */
export function deleteRefusal(
  type: { id: string; name: string; memberCount: number },
  types: { id: string; name: string; buildsOnId: string | null }[],
  when = "this term",
): string | null {
  const builder = types.find((t) => t.buildsOnId === type.id);
  if (builder) {
    return `${builder.name} builds on ${type.name}. Change ${builder.name} first.`;
  }
  if (type.memberCount > 0) {
    const n = type.memberCount;
    return `${n} ${n === 1 ? "member has" : "members have"} it ${when}. Give them another status first.`;
  }
  return null;
}
