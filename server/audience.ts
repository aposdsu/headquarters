import { and, asc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { AnnouncementAudience } from "../lib/announcements.ts";
import { type Reach, typeChain } from "../lib/audience.ts";
import type { OfferedType } from "../lib/included-types.ts";
import type { Database } from "./db/index.ts";
import { groupsOf } from "./group-members.ts";
import {
  accountTypes,
  admins,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  terms,
} from "./db/schema.ts";
import { can, holdsOn, type Access } from "./permissions/check.ts";
import { dayThatCounts } from "./terms.ts";

// Who an audience reaches: the one place HQ works it out, for every shape an
// audience is stored in. In a term, a group reaches the holders of its live
// positions and of the position that leads it, a position its holders, a member themself, and an account type
// its own members and those of every type that builds on it, however far
// down: choosing a type always includes the types built on it. The executive
// board is the group marked as it, with the chapter's admins. Removed members
// are never reached. Permissions resolve their own grants and don't use this.

/** One target per row, as `task_audiences` and every `<thing>_audiences` table stores it. */
export type AudienceRow = {
  accountTypeId: string | null;
  groupId: string | null;
  positionId: string | null;
  memberId: string | null;
};

/** Any mix of account types, groups, positions and members, as forms and jsonb columns hold it. */
export type Targets = {
  accountTypeIds: string[];
  groupIds: string[];
  positionIds: string[];
  memberIds?: string[];
};

/**
 * Every shape an audience is stored in. "everyone" is the whole chapter, for
 * the things where that's a choice; an empty list of rows or targets reaches
 * nobody.
 */
export type Audience =
  "everyone" | AudienceRow[] | Targets | AnnouncementAudience;

type Chosen = Required<Targets> & { executiveBoard: boolean };

const NONE: Chosen = {
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
  memberIds: [],
  executiveBoard: false,
};

/** An audience as the targets it names, or "everyone". */
export function chosen(audience: Audience): Chosen | "everyone" {
  if (audience === "everyone") return "everyone";
  if (Array.isArray(audience)) {
    const ids = (k: keyof AudienceRow) => audience.flatMap((r) => r[k] ?? []);
    return {
      ...NONE,
      accountTypeIds: ids("accountTypeId"),
      groupIds: ids("groupId"),
      positionIds: ids("positionId"),
      memberIds: ids("memberId"),
    };
  }
  if (!("kind" in audience)) {
    return { ...NONE, ...audience, memberIds: audience.memberIds ?? [] };
  }
  switch (audience.kind) {
    case "everyone":
      return "everyone";
    case "executive-board":
      return { ...NONE, executiveBoard: true };
    case "account-types":
      return { ...NONE, accountTypeIds: audience.accountTypeIds };
    case "custom":
      return { ...NONE, ...audience };
  }
}

/** What `reachesMember` reads of a member's access. */
export type Reacher = Pick<
  Access,
  | "memberId"
  | "isAdmin"
  | "onExecutiveBoard"
  | "accountTypeIds"
  | "groupIds"
  | "positionIds"
>;

/**
 * Whether an audience reaches the member today. Their access already holds
 * their type and every type it builds on, so a type chosen anywhere up their
 * chain reaches them.
 */
export function reachesMember(access: Reacher, audience: Audience): boolean {
  const a = chosen(audience);
  if (a === "everyone") return true;
  const any = (ids: string[], theirs: string[]) =>
    ids.some((id) => theirs.includes(id));
  return (
    (a.executiveBoard && (access.isAdmin || access.onExecutiveBoard)) ||
    a.memberIds.includes(access.memberId) ||
    any(a.accountTypeIds, access.accountTypeIds) ||
    any(a.groupIds, access.groupIds) ||
    any(a.positionIds, access.positionIds)
  );
}

/**
 * Whether the member sees a calendar and its events. People with "Manage
 * calendars" see every calendar, so they can look after it.
 */
export function canSeeCalendar(
  access: Access,
  calendar: { audience: "everyone" | AudienceRow[] },
): boolean {
  return (
    can(access, "manage-calendars") || reachesMember(access, calendar.audience)
  );
}

/**
 * The account types in Chapter settings' order, by their plural names, with
 * what each builds on. Deleted ones are there to name past audiences.
 */
export async function typesInOrder(
  db: Database,
): Promise<(OfferedType & { name: string })[]> {
  const types = await db
    .select()
    .from(accountTypes)
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
  const buildsOn = new Map(
    types.flatMap((t) => (t.buildsOnId ? [[t.id, t.buildsOnId] as const] : [])),
  );
  return types.map((t) => ({
    id: t.id,
    name: t.name,
    plural: t.pluralName || t.name,
    chain: typeChain(buildsOn, t.id).slice(1),
    deleted: t.deletedAt !== null,
  }));
}

/**
 * Which of these are still in HQ. A deleted account type, group or position
 * and a removed member keep their rows wherever they were chosen, and reach
 * nobody.
 */
export async function stillInHq(
  db: Database,
  rows: { [K in keyof AudienceRow]?: AudienceRow[K] }[],
): Promise<Set<string>> {
  const ids = (k: keyof AudienceRow) => rows.flatMap((r) => r[k] ?? []);
  const live = new Set<string>();
  // One after another: inside a transaction they share one connection.
  for (const [table, gone, chosenIds] of [
    [accountTypes, accountTypes.deletedAt, ids("accountTypeId")],
    [groups, groups.deletedAt, ids("groupId")],
    [positions, positions.deletedAt, ids("positionId")],
    [members, members.removedAt, ids("memberId")],
  ] as const) {
    if (!chosenIds.length) continue;
    const found = await db
      .select({ id: table.id })
      .from(table)
      .where(and(inArray(table.id, chosenIds), isNull(gone)));
    for (const { id } of found) live.add(id);
  }
  return live;
}

/** The term and day to read an audience on, as `loadReach` and those below take them. */
export type HeldOn = [termId: string | null, on: { day?: string }];

/**
 * Whoever holds things today, as the permission check has it: between terms
 * nobody does. For what decides or shows who may see or do something.
 */
export async function heldToday(db: Database): Promise<HeldOn> {
  const counts = await dayThatCounts(db);
  return counts && counts.day === counts.today
    ? [counts.termId, { day: counts.day }]
    : [null, {}];
}

/**
 * The same, but between terms whoever held them on the nearest day of the term
 * marked current. For reaching people, who are still there over a break.
 */
export async function heldThroughBreaks(db: Database): Promise<HeldOn> {
  const counts = await dayThatCounts(db);
  return counts ? [counts.termId, { day: counts.day }] : [null, {}];
}

/**
 * Who each account type, group and position reaches in a term, as reach keys,
 * with each live position's group and the type each type builds on, for
 * counting and checking audiences on a form. Removed members are left out.
 * With `day`, a day in that term, a position handed over early counts for its
 * next holders, as it does for what they may do: `heldToday` and
 * `heldThroughBreaks` give both. Without it, it's the term's own holders.
 */
export async function loadReach(
  db: Database,
  termId: string | null,
  { day }: { day?: string } = {},
): Promise<Reach> {
  const reach: Reach = {
    members: new Map(),
    groupOf: new Map(),
    buildsOn: new Map(),
  };
  const add = (key: string, memberId: string) =>
    reach.members.set(key, (reach.members.get(key) ?? new Set()).add(memberId));
  // One after another: inside a transaction they share one connection.
  const typed = termId
    ? await db
        .select({
          memberId: memberAccountTypes.memberId,
          accountTypeId: memberAccountTypes.accountTypeId,
        })
        .from(memberAccountTypes)
        .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
        .where(
          and(eq(memberAccountTypes.termId, termId), isNull(members.removedAt)),
        )
    : [];
  const held = termId
    ? await db
        .select({
          memberId: positionHolders.memberId,
          positionId: positionHolders.positionId,
          // Read for a day, it's who leads now; else who did in that term.
          groupIds: groupsOf(day ? "now" : "term"),
        })
        .from(positionHolders)
        .innerJoin(positions, eq(positions.id, positionHolders.positionId))
        .innerJoin(members, eq(members.id, positionHolders.memberId))
        .innerJoin(terms, eq(terms.id, positionHolders.termId))
        .where(
          and(
            day
              ? holdsOn(db, day)
              : and(
                  eq(positionHolders.termId, termId),
                  eq(positionHolders.recordOnly, false),
                ),
            isNull(members.removedAt),
          ),
        )
    : [];
  const live = await db
    .select({ id: positions.id, groupId: positions.groupId })
    .from(positions)
    .where(isNull(positions.deletedAt));
  const types = await db
    .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
    .from(accountTypes);
  for (const p of live) reach.groupOf.set(p.id, p.groupId);
  for (const t of types) {
    if (t.buildsOnId) reach.buildsOn.set(t.id, t.buildsOnId);
  }
  for (const t of typed) {
    for (const type of typeChain(reach.buildsOn, t.accountTypeId)) {
      add(`account-type:${type}`, t.memberId);
    }
  }
  for (const h of held) {
    // A deleted position reaches nobody; its rows stay for past terms.
    if (!reach.groupOf.has(h.positionId)) continue;
    add(`position:${h.positionId}`, h.memberId);
    for (const id of h.groupIds) add(`group:${id}`, h.memberId);
  }
  return reach;
}

/**
 * Who audiences reach in a term, read once for any number of them. With `day`,
 * a position handed over early reaches its next holders, as in `loadReach`.
 */
export async function audienceReader(
  db: Database,
  termId: string | null,
  on: { day?: string } = {},
): Promise<(audience: Audience) => string[]> {
  const reach = await loadReach(db, termId, on);
  const live = await db
    .select({ id: members.id })
    .from(members)
    .where(isNull(members.removedAt));
  const board = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.isExecutiveBoard, true), isNull(groups.deletedAt)));
  const admin = await db.select({ id: admins.memberId }).from(admins);
  const inChapter = new Set(live.map((m) => m.id));
  return (audience) => {
    const a = chosen(audience);
    if (a === "everyone") return [...inChapter];
    const found = new Set(a.memberIds);
    const add = (key: string) => {
      for (const id of reach.members.get(key) ?? []) found.add(id);
    };
    for (const id of a.accountTypeIds) add(`account-type:${id}`);
    for (const id of a.groupIds) add(`group:${id}`);
    for (const id of a.positionIds) add(`position:${id}`);
    if (a.executiveBoard) {
      for (const g of board) add(`group:${g.id}`);
      for (const m of admin) found.add(m.id);
    }
    return [...found].filter((id) => inChapter.has(id));
  };
}

/** Every member an audience reaches in a term, each once. */
export async function reachedMembers(
  db: Database,
  audience: Audience,
  termId: string | null,
  on: { day?: string } = {},
): Promise<string[]> {
  return (await audienceReader(db, termId, on))(audience);
}

/**
 * Which rows of a `<thing>_audiences` table reach a member in a term, as a
 * condition on its columns, so one query finds everything that's for them.
 */
export async function rowsReaching(
  db: Database,
  memberId: string,
  termId: string,
  table: Record<keyof AudienceRow, AnyPgColumn>,
): Promise<SQL> {
  const held = await db
    .select({
      positionId: positionHolders.positionId,
      groupIds: groupsOf("term"),
    })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(terms, eq(terms.id, positionHolders.termId))
    .where(
      and(
        eq(positionHolders.memberId, memberId),
        eq(positionHolders.termId, termId),
        eq(positionHolders.recordOnly, false),
        isNull(positions.deletedAt),
      ),
    );
  const typed = await db
    .select({ id: memberAccountTypes.accountTypeId })
    .from(memberAccountTypes)
    .where(
      and(
        eq(memberAccountTypes.memberId, memberId),
        eq(memberAccountTypes.termId, termId),
      ),
    );
  const types = typed.length
    ? await db
        .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
        .from(accountTypes)
    : [];
  const buildsOn = new Map(
    types.flatMap((t) => (t.buildsOnId ? [[t.id, t.buildsOnId] as const] : [])),
  );
  // A row for any type up their type's chain reaches them.
  const typeIds = typed.flatMap((t) => typeChain(buildsOn, t.id));
  const any = (column: AnyPgColumn, ids: string[]) =>
    ids.length ? [inArray(column, ids)] : [];
  return or(
    eq(table.memberId, memberId),
    ...any(table.accountTypeId, typeIds),
    ...any(
      table.groupId,
      held.flatMap((h) => h.groupIds),
    ),
    ...any(
      table.positionId,
      held.map((h) => h.positionId),
    ),
  )!;
}
