import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";

// A member's name as HQ shows it, on every screen and in every email: their
// preferred first name (or their first name when they haven't given one),
// then their last name. Nothing else in HQ builds a name from the members
// table's columns: read names through this file, so a later change to how
// names show (a middle name, say) changes every screen at once.
//
// - Have the row already? `memberName(row)` and `memberInitials(row)`.
// - Have ids? `loadMemberNames(db, ids)`: one query for any number of them.
// - Sorting or searching by name in SQL? `memberNameSql` and
//   `shownFirstNameSql`, which match `memberName` exactly.
//
// The full first name is private (only the member and officers who manage
// the roster see it), so it never comes back from here.

/** The columns a name is made from, as the members table has them. */
export type NameParts = {
  firstName: string;
  preferredFirstName: string | null;
  lastName: string;
};

/** A member's name and what goes with it wherever HQ shows a person. */
export type MemberName = {
  id: string;
  /** "Ava Lin": the shown first name, then the last name. */
  name: string;
  /** The preferred first name, or the first name when there's none. */
  firstName: string;
  lastName: string;
  /** Shown after the name on profiles and the roster; null when not given. */
  pronouns: string | null;
  /** For the avatar with no photo: "AL". */
  initials: string;
};

/** The preferred first name, or the first name when it's blank or missing. */
export function shownFirstName(m: NameParts): string {
  return m.preferredFirstName?.trim() || m.firstName.trim();
}

/** "Ava Lin": the shown first name and the last name. */
export function memberName(m: NameParts): string {
  return `${shownFirstName(m)} ${m.lastName.trim()}`.trim();
}

/** The first letters of the shown first name and the last name, in capitals. */
export function memberInitials(m: NameParts): string {
  const first = [...shownFirstName(m)][0] ?? "";
  const last = [...m.lastName.trim()][0] ?? "";
  return (first + last).toLocaleUpperCase();
}

/** `memberName` with the id and pronouns, for a row read from the database. */
export function toMemberName(
  m: NameParts & { id: string; pronouns: string | null },
): MemberName {
  return {
    id: m.id,
    name: memberName(m),
    firstName: shownFirstName(m),
    lastName: m.lastName.trim(),
    pronouns: m.pronouns?.trim() || null,
    initials: memberInitials(m),
  };
}

/** What stands in for the name of someone whose account was deleted, where HQ doesn't keep it. */
export const FORMER_MEMBER = "Former member";

/** The columns `toMemberName` needs, for a query's select. */
export const memberNameColumns = {
  id: members.id,
  firstName: members.firstName,
  preferredFirstName: members.preferredFirstName,
  lastName: members.lastName,
  pronouns: members.pronouns,
};

/**
 * The names of these members, keyed by id, in one query. Ids with no member
 * are left out, so check `.get(id)` before using it.
 */
export async function loadMemberNames(
  db: Database,
  memberIds: readonly string[],
): Promise<Map<string, MemberName>> {
  const ids = [...new Set(memberIds)];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select(memberNameColumns)
    .from(members)
    .where(inArray(members.id, ids));
  return new Map(rows.map((r) => [r.id, toMemberName(r)]));
}

/** Someone whose account was deleted, where HQ doesn't keep the name. */
export const formerMember = (id: string) => ({
  id,
  name: FORMER_MEMBER,
  firstName: FORMER_MEMBER,
  initials: "",
});

/**
 * The names of these members for the places that don't keep a deleted
 * account's, such as the family tree: "Former member" for those.
 */
export async function loadNamesOrFormer(
  db: Database,
  memberIds: readonly string[],
): Promise<
  Map<string, Pick<MemberName, "id" | "name" | "firstName" | "initials">>
> {
  const names = await loadMemberNames(db, memberIds);
  const deleted = await deletedAmong(db, [...names.keys()]);
  return new Map([
    ...names,
    ...[...deleted].map((id) => [id, formerMember(id)] as const),
  ]);
}

/**
 * Which of these accounts were deleted. The chapter's records keep their
 * names, as plain text: there's no profile to open.
 */
export async function deletedAmong(
  db: Database,
  memberIds: readonly string[],
): Promise<Set<string>> {
  if (!memberIds.length) return new Set();
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(inArray(members.id, [...memberIds]), isNotNull(members.deletedAt)),
    );
  return new Set(rows.map((r) => r.id));
}

/**
 * An event's organiser by name, or null when it has none. "Former member" when
 * their account was deleted before the event started: they never ran it. One
 * that had started keeps the name. `inChapter` is whether they can still be
 * asked about it.
 */
export async function organiserOf(
  db: Database,
  event: { organiserId: string | null; starts: Date },
): Promise<{ name: string; inChapter: boolean } | null> {
  if (!event.organiserId) return null;
  const [row] = await db
    .select({
      ...memberNameColumns,
      deletedAt: members.deletedAt,
      removedAt: members.removedAt,
    })
    .from(members)
    .where(eq(members.id, event.organiserId));
  if (!row) return null;
  const never = row.deletedAt !== null && row.deletedAt < event.starts;
  return {
    name: never ? FORMER_MEMBER : memberName(row),
    inChapter: row.deletedAt === null && row.removedAt === null,
  };
}

/** SQL for the shown first name, for ordering and searching. */
export const shownFirstNameSql: SQL<string> = sql<string>`coalesce(nullif(btrim(${members.preferredFirstName}), ''), btrim(${members.firstName}))`;

/** SQL for `memberName`, for ordering and searching ("Ava Lin"). */
export const memberNameSql: SQL<string> = sql<string>`btrim(${shownFirstNameSql} || ' ' || btrim(${members.lastName}))`;
