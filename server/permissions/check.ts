import {
  and,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { typeChain } from "../../lib/audience.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { groupsOf } from "../group-members.ts";
import {
  accountTypes,
  admins,
  calendarEditors,
  grants,
  groups,
  memberAccountTypes,
  positionHolders,
  positionOverrides,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  terms,
} from "../db/schema.ts";
import { termIncludingToday } from "../terms.ts";
import { isPermission, PERMISSIONS, type Permission } from "./list.ts";
import { allIn } from "../in-turn.ts";

/** Where one of a member's permissions comes from. */
export type Source =
  | { kind: "admin" }
  | {
      kind: "group" | "position" | "account-type" | "member";
      roleId: string;
      roleName: string;
      termId: string;
      groupId?: string;
      positionId?: string;
      accountTypeId?: string;
      /** A group's role reaching whoever leads the group, not a holder in it. */
      leads?: true;
    }
  | { kind: "override"; overrideId: string; positionId: string };

/**
 * Everything the permission check needs about one member today, read once
 * per request. Feature switches reuse the groups, positions and account type
 * so they add no database read.
 */
export type Access = {
  memberId: string;
  isAdmin: boolean;
  /**
   * Groups they're in today: those of the positions they hold, and those the
   * positions lead.
   */
  groupIds: string[];
  /** Positions they hold in a term that includes today. */
  positionIds: string[];
  /** Whether one of those positions is in the group marked the executive board. */
  onExecutiveBoard: boolean;
  /** Their account type in the term that includes today, if recorded. */
  accountTypeId: string | null;
  /**
   * That account type and every type it builds on, so a role given to one of
   * them reaches the member. Grants use these; switches use only the
   * member's own type.
   */
  accountTypeIds: string[];
  permissions: Map<Permission, Source[]>;
  /**
   * Roles granted this term to them or to a group, position or account type
   * of theirs, whatever the roles hold: a calendar's editors can be a role.
   */
  roleIds: string[];
  /** Calendars whose editors include them, by role, group, position or name. */
  editsCalendarIds: ReadonlySet<string>;
  /** The chapter lets an event's organiser and chairs change, cancel and delete it. */
  chairsCanEdit: boolean;
  /**
   * What an override on a position they hold takes away, with the override.
   * It beats every role and grant, so these aren't in `permissions`. Admins
   * keep everything, so theirs is always empty.
   */
  takenAway: Map<Permission, Source[]>;
};

/**
 * Which rows of `position_holders` count on a day, for a query that joins their
 * `terms`: those of the term that includes it, unless the position's transition
 * to next term has finished, when next term's count instead. One that's only a
 * record never does.
 */
export function holdsOn(db: Database, day: string): SQL {
  // The position's finished transition from this holding's term, or into it
  // from that day's term.
  const fromTerms = alias(terms, "from_terms");
  const handedOver = (side: "from" | "to") =>
    db
      .select({ one: sql`1` })
      .from(positionTransitions)
      .innerJoin(fromTerms, eq(fromTerms.id, positionTransitions.fromTermId))
      .where(
        and(
          eq(positionTransitions.positionId, positionHolders.positionId),
          eq(
            side === "from"
              ? positionTransitions.fromTermId
              : positionTransitions.toTermId,
            positionHolders.termId,
          ),
          isNotNull(positionTransitions.completedAt),
          lte(fromTerms.startsOn, day),
          gte(fromTerms.endsOn, day),
        ),
      );
  return and(
    eq(positionHolders.recordOnly, false),
    or(
      and(
        lte(terms.startsOn, day),
        gte(terms.endsOn, day),
        not(exists(handedOver("from"))),
      ),
      exists(handedOver("to")),
    ),
  )!;
}

/**
 * Reads a member's access for today (in the chapter's time zone). The term
 * whose dates include today decides everything, not the term marked current:
 * a position counts from its term's first day to its last, unless its
 * transition to next term finished sooner: from then on it counts for next
 * term's holders instead (someone holding it in both keeps it). Every grant,
 * whatever it's given to, counts only during its term. Between terms only
 * admins have permissions. Grants that need approval aren't used yet.
 * Overrides on a position they hold come last: one that adds gives the
 * permission, and one that takes away removes it whatever else gives it,
 * except from admins.
 */
export async function loadAccess(
  db: Database,
  memberId: string,
): Promise<Access> {
  const settings = await getChapterSettings(db);
  const today = chapterToday(settings.timeZone);
  const termToday = and(lte(terms.startsOn, today), gte(terms.endsOn, today));
  const [admin, held, accountType] = await allIn(db, [
    async () =>
      db
        .select({ memberId: admins.memberId })
        .from(admins)
        .where(eq(admins.memberId, memberId)),
    async () =>
      db
        .select({
          positionId: positionHolders.positionId,
          groupId: positions.groupId,
          groupIds: groupsOf("now"),
          onBoard: groups.isExecutiveBoard,
          // Each position's overrides come with it, one row each, so they
          // cost no read of their own.
          overrideId: positionOverrides.id,
          permission: positionOverrides.permission,
          effect: positionOverrides.effect,
        })
        .from(positionHolders)
        .innerJoin(positions, eq(positions.id, positionHolders.positionId))
        .innerJoin(groups, eq(groups.id, positions.groupId))
        .innerJoin(terms, eq(terms.id, positionHolders.termId))
        .leftJoin(
          positionOverrides,
          eq(positionOverrides.positionId, positionHolders.positionId),
        )
        .where(
          and(
            eq(positionHolders.memberId, memberId),
            holdsOn(db, today),
            // A deleted position gives nothing; its rows stay for past terms.
            isNull(positions.deletedAt),
          ),
        ),
    async () =>
      db
        .select({
          accountTypeId: memberAccountTypes.accountTypeId,
          buildsOnId: accountTypes.buildsOnId,
        })
        .from(memberAccountTypes)
        .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
        .innerJoin(
          accountTypes,
          eq(accountTypes.id, memberAccountTypes.accountTypeId),
        )
        .where(and(eq(memberAccountTypes.memberId, memberId), termToday)),
  ]);

  const positionIds = unique(held.map((h) => h.positionId));
  const groupIds = unique(held.flatMap((h) => h.groupIds));
  const accountTypeId = accountType[0]?.accountTypeId ?? null;
  // Most types build on nothing, so the chain is read only when one does.
  const accountTypeIds = !accountTypeId
    ? []
    : accountType[0].buildsOnId
      ? await withBuiltOn(db, accountTypeId)
      : [accountTypeId];

  const reaches: SQL[] = [eq(grants.memberId, memberId)];
  if (groupIds.length) reaches.push(inArray(grants.groupId, groupIds));
  if (positionIds.length) reaches.push(inArray(grants.positionId, positionIds));
  if (accountTypeIds.length) {
    reaches.push(inArray(grants.accountTypeId, accountTypeIds));
  }

  const granted = await db
    .select({
      permission: rolePermissions.permission,
      roleId: roles.id,
      roleName: roles.name,
      termId: grants.termId,
      groupId: grants.groupId,
      positionId: grants.positionId,
      accountTypeId: grants.accountTypeId,
      memberId: grants.memberId,
    })
    .from(grants)
    .innerJoin(terms, eq(terms.id, grants.termId))
    .innerJoin(roles, eq(roles.id, grants.roleId))
    // A role holding no permission still makes its holders a calendar's editors.
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(termToday, eq(grants.needsApproval, false), or(...reaches)));
  const roleIds = unique(granted.map((g) => g.roleId));

  const editorReaches: SQL[] = [eq(calendarEditors.memberId, memberId)];
  if (roleIds.length)
    editorReaches.push(inArray(calendarEditors.roleId, roleIds));
  if (groupIds.length) {
    editorReaches.push(inArray(calendarEditors.groupId, groupIds));
  }
  if (positionIds.length) {
    editorReaches.push(inArray(calendarEditors.positionId, positionIds));
  }
  const editing = await db
    .select({ calendarId: calendarEditors.calendarId })
    .from(calendarEditors)
    .where(or(...editorReaches));

  return assembleAccess({
    memberId,
    isAdmin: admin.length > 0,
    held,
    accountTypeId,
    accountTypeIds,
    granted,
    editsCalendarIds: new Set(editing.map((e) => e.calendarId)),
    chairsCanEdit: settings.chairsCanEditEvents,
  });
}

/** A position a member holds, one row for each of its overrides. */
type HeldRow = {
  positionId: string;
  /** The position's own group. */
  groupId: string;
  /** Every group holding it puts them in. */
  groupIds: string[];
  onBoard: boolean;
  overrideId: string | null;
  permission: string | null;
  effect: "add" | "take-away" | null;
};

/** A grant reaching the member, one row for each permission its role holds. */
type GrantRow = {
  permission: string | null;
  roleId: string;
  roleName: string;
  termId: string;
  groupId: string | null;
  positionId: string | null;
  accountTypeId: string | null;
  memberId: string | null;
};

/**
 * A member's access from what they hold: their positions with their
 * overrides, their account type, the grants that reach them and the
 * calendars they edit.
 */
function assembleAccess(from: {
  memberId: string;
  isAdmin: boolean;
  held: readonly HeldRow[];
  accountTypeId: string | null;
  accountTypeIds: string[];
  granted: readonly GrantRow[];
  editsCalendarIds: ReadonlySet<string>;
  chairsCanEdit: boolean;
}): Access {
  const { held, granted, isAdmin } = from;
  const permissions = new Map<Permission, Source[]>();
  const add = (permission: Permission, source: Source) =>
    permissions.set(permission, [
      ...(permissions.get(permission) ?? []),
      source,
    ]);

  if (isAdmin) {
    for (const { name } of PERMISSIONS) add(name, { kind: "admin" });
  }
  for (const g of granted) {
    // A name dropped from the list in code no longer means anything.
    if (!g.permission || !isPermission(g.permission)) continue;
    const base = { roleId: g.roleId, roleName: g.roleName, termId: g.termId };
    if (g.groupId)
      add(g.permission, {
        kind: "group",
        ...base,
        groupId: g.groupId,
        ...(!held.some((h) => h.groupId === g.groupId) && { leads: true }),
      });
    else if (g.positionId)
      add(g.permission, {
        kind: "position",
        ...base,
        positionId: g.positionId,
      });
    else if (g.accountTypeId)
      add(g.permission, {
        kind: "account-type",
        ...base,
        accountTypeId: g.accountTypeId,
      });
    else add(g.permission, { kind: "member", ...base });
  }

  const takenAway = new Map<Permission, Source[]>();
  for (const o of held) {
    if (!o.overrideId || !o.permission || !isPermission(o.permission)) {
      continue;
    }
    const source: Source = {
      kind: "override",
      overrideId: o.overrideId,
      positionId: o.positionId,
    };
    if (o.effect === "add") add(o.permission, source);
    else if (!isAdmin) {
      takenAway.set(o.permission, [
        ...(takenAway.get(o.permission) ?? []),
        source,
      ]);
    }
  }
  // Taking away wins over adding, even from another position they hold.
  for (const permission of takenAway.keys()) permissions.delete(permission);

  return {
    memberId: from.memberId,
    isAdmin,
    groupIds: unique(held.flatMap((h) => h.groupIds)),
    positionIds: unique(held.map((h) => h.positionId)),
    onExecutiveBoard: held.some((h) => h.onBoard),
    accountTypeId: from.accountTypeId,
    accountTypeIds: from.accountTypeIds,
    permissions,
    roleIds: unique(granted.map((g) => g.roleId)),
    editsCalendarIds: from.editsCalendarIds,
    chairsCanEdit: from.chairsCanEdit,
    takenAway,
  };
}

/** What will carry over to a term that hasn't started, from the one before it. */
export type Carrying = {
  to: string;
  from: string;
  /** `positionId memberId` for each holder who carries on. */
  holders: ReadonlySet<string>;
  grantIds: ReadonlySet<string>;
};

/**
 * Members' access in each of some terms, read the way loadAccess reads today's
 * but from what they held in that term: its positions, its account type and
 * its grants. Gives a lookup by term and member, in a fixed number of queries
 * however many terms and members. What's in `carrying` counts as there already.
 * For what they may do today, use `loadAccessOfMany`: a position can be handed
 * over before its term ends.
 */
export const loadTermAccess = (
  db: Database,
  termIds: readonly string[],
  memberIds: readonly string[],
  carrying: readonly Carrying[] = [],
) => readAccess(db, termIds, memberIds, { carrying });

/** What `loadAccess` gives for each of these members, in a fixed number of queries. */
export async function loadAccessOfMany(
  db: Database,
  memberIds: readonly string[],
): Promise<(memberId: string) => Access> {
  const settings = await getChapterSettings(db);
  const term = await termIncludingToday(db);
  const accessIn = await readAccess(db, term ? [term.id] : [], memberIds, {
    day: chapterToday(settings.timeZone),
    settings,
  });
  return (memberId) => accessIn(term?.id ?? "", memberId);
}

/** With `day`, the one term given is that day's, and its positions count for whoever holds them then. */
async function readAccess(
  db: Database,
  termIds: readonly string[],
  memberIds: readonly string[],
  {
    carrying = [],
    day,
    settings: read,
  }: {
    carrying?: readonly Carrying[];
    day?: string;
    settings?: Awaited<ReturnType<typeof getChapterSettings>>;
  },
): Promise<(termId: string, memberId: string) => Access> {
  const inTerms = [...new Set([...termIds, ...carrying.map((c) => c.from)])];
  const who = [...memberIds];
  const some = who.length > 0;
  // One after another: inside a transaction they share one connection.
  const settings = read ?? (await getChapterSettings(db));
  const admin = some
    ? await db
        .select({ memberId: admins.memberId })
        .from(admins)
        .where(inArray(admins.memberId, who))
    : [];
  const held = some
    ? await db
        .select({
          termId: positionHolders.termId,
          memberId: positionHolders.memberId,
          positionId: positionHolders.positionId,
          groupId: positions.groupId,
          groupIds: groupsOf(day ? "now" : "term"),
          // What carries into a later term goes with who leads now.
          groupIdsNow: groupsOf("now"),
          onBoard: groups.isExecutiveBoard,
          overrideId: positionOverrides.id,
          permission: positionOverrides.permission,
          effect: positionOverrides.effect,
        })
        .from(positionHolders)
        .innerJoin(positions, eq(positions.id, positionHolders.positionId))
        .innerJoin(groups, eq(groups.id, positions.groupId))
        .innerJoin(terms, eq(terms.id, positionHolders.termId))
        .leftJoin(
          positionOverrides,
          eq(positionOverrides.positionId, positionHolders.positionId),
        )
        .where(
          and(
            day
              ? holdsOn(db, day)
              : and(
                  inArray(positionHolders.termId, inTerms),
                  eq(positionHolders.recordOnly, false),
                ),
            inArray(positionHolders.memberId, who),
            // A deleted position gives nothing; its rows stay for past terms.
            isNull(positions.deletedAt),
          ),
        )
    : [];
  // Someone it was handed to early holds it in the term they'll start in.
  if (day) for (const h of held) h.termId = inTerms[0]!;
  const typed = some
    ? await db
        .select({
          termId: memberAccountTypes.termId,
          memberId: memberAccountTypes.memberId,
          accountTypeId: memberAccountTypes.accountTypeId,
        })
        .from(memberAccountTypes)
        .where(
          and(
            inArray(memberAccountTypes.termId, inTerms),
            inArray(memberAccountTypes.memberId, who),
          ),
        )
    : [];
  const types = typed.length
    ? await db
        .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
        .from(accountTypes)
    : [];
  const granted = some
    ? await db
        .select({
          id: grants.id,
          permission: rolePermissions.permission,
          roleId: roles.id,
          roleName: roles.name,
          termId: grants.termId,
          groupId: grants.groupId,
          positionId: grants.positionId,
          accountTypeId: grants.accountTypeId,
          memberId: grants.memberId,
        })
        .from(grants)
        .innerJoin(roles, eq(roles.id, grants.roleId))
        // A role holding no permission still makes its holders a calendar's editors.
        .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
        .where(
          and(inArray(grants.termId, inTerms), eq(grants.needsApproval, false)),
        )
    : [];
  for (const { to: termId, from, holders, grantIds } of carrying) {
    const before = <T extends { termId: string }>(rows: T[]) =>
      rows.filter((r) => r.termId === from).map((r) => ({ ...r, termId }));
    held.push(
      ...before(held)
        .filter((h) => holders.has(`${h.positionId} ${h.memberId}`))
        .map((h) => ({ ...h, groupIds: h.groupIdsNow })),
    );
    granted.push(...before(granted).filter((g) => grantIds.has(g.id)));
    // A status already set for the new term is the one they'll have.
    const set = new Set(
      typed.flatMap((t) => (t.termId === termId ? t.memberId : [])),
    );
    typed.push(...before(typed).filter((t) => !set.has(t.memberId)));
  }
  const editors = some ? await db.select().from(calendarEditors) : [];

  const buildsOn = new Map(
    types.flatMap((t) => (t.buildsOnId ? [[t.id, t.buildsOnId] as const] : [])),
  );
  const adminIds = new Set(admin.map((a) => a.memberId));
  const found = new Map<string, Access>();
  return (termId, memberId) => {
    const key = `${termId}:${memberId}`;
    const known = found.get(key);
    if (known) return known;
    const theirs = held.filter(
      (h) => h.termId === termId && h.memberId === memberId,
    );
    const groupIds = new Set(theirs.flatMap((h) => h.groupIds));
    const positionIds = new Set(theirs.map((h) => h.positionId));
    const accountTypeId =
      typed.find((t) => t.termId === termId && t.memberId === memberId)
        ?.accountTypeId ?? null;
    const accountTypeIds = accountTypeId
      ? typeChain(buildsOn, accountTypeId)
      : [];
    const reaching = granted.filter(
      (g) =>
        g.termId === termId &&
        (g.memberId === memberId ||
          (g.groupId !== null && groupIds.has(g.groupId)) ||
          (g.positionId !== null && positionIds.has(g.positionId)) ||
          (g.accountTypeId !== null &&
            accountTypeIds.includes(g.accountTypeId))),
    );
    const roleIds = new Set(reaching.map((g) => g.roleId));
    const editing = editors.filter(
      (e) =>
        e.memberId === memberId ||
        (e.roleId !== null && roleIds.has(e.roleId)) ||
        (e.groupId !== null && groupIds.has(e.groupId)) ||
        (e.positionId !== null && positionIds.has(e.positionId)),
    );
    const access = assembleAccess({
      memberId,
      isAdmin: adminIds.has(memberId),
      held: theirs,
      accountTypeId,
      accountTypeIds,
      granted: reaching,
      editsCalendarIds: new Set(editing.map((e) => e.calendarId)),
      chairsCanEdit: settings.chairsCanEditEvents,
    });
    found.set(key, access);
    return access;
  };
}

/**
 * An account type and every type it builds on, one after another, so a loop
 * (which the actions refuse) could never make this run on.
 */
async function withBuiltOn(db: Database, id: string): Promise<string[]> {
  const all = await db
    .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
    .from(accountTypes);
  const buildsOn = new Map(all.map((t) => [t.id, t.buildsOnId]));
  const chain = [id];
  for (
    let next = buildsOn.get(id);
    next && !chain.includes(next);
    next = buildsOn.get(next)
  ) {
    chain.push(next);
  }
  return chain;
}

/** Whether the member may take an action that needs this permission. */
export function can(access: Access, permission: Permission): boolean {
  return access.permissions.has(permission);
}

/**
 * Whether they may create, change, cancel and delete the calendar's events
 * and choose its editors. An event on no calendar (no main requirement and
 * none picked) is left to whoever has Edit all calendars.
 */
export function canEditCalendar(
  access: Access,
  calendarId: string | null,
): boolean {
  return (
    can(access, "edit-all-calendars") ||
    (calendarId !== null && access.editsCalendarIds.has(calendarId))
  );
}

/** Whether they can edit at least one calendar, and so may make events. */
export function editsACalendar(access: Access): boolean {
  return can(access, "edit-all-calendars") || access.editsCalendarIds.size > 0;
}

/** Every permission the member has, in HQ's list order, with where each comes from. */
export function listPermissions(
  access: Access,
): { permission: Permission; sources: Source[] }[] {
  return PERMISSIONS.filter((e) => access.permissions.has(e.name)).map((e) => ({
    permission: e.name,
    sources: access.permissions.get(e.name)!,
  }));
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
