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
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  admins,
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
import { isPermission, PERMISSIONS, type Permission } from "./list.ts";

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
  /** Groups of the positions they hold in a term that includes today. */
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
   * What an override on a position they hold takes away, with the override.
   * It beats every role and grant, so these aren't in `permissions`. Admins
   * keep everything, so theirs is always empty.
   */
  takenAway: Map<Permission, Source[]>;
};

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
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const termToday = and(lte(terms.startsOn, today), gte(terms.endsOn, today));
  // The position's finished transition from this holding's term, or into it
  // from today's term.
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
          lte(fromTerms.startsOn, today),
          gte(fromTerms.endsOn, today),
        ),
      );

  const [admin, held, accountType] = await Promise.all([
    db
      .select({ memberId: admins.memberId })
      .from(admins)
      .where(eq(admins.memberId, memberId)),
    db
      .select({
        positionId: positionHolders.positionId,
        groupId: positions.groupId,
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
          or(
            and(termToday, not(exists(handedOver("from")))),
            exists(handedOver("to")),
          ),
          // A deleted position gives nothing; its rows stay for past terms.
          isNull(positions.deletedAt),
        ),
      ),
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
  const groupIds = unique(held.map((h) => h.groupId));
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
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(termToday, eq(grants.needsApproval, false), or(...reaches)));

  const permissions = new Map<Permission, Source[]>();
  const add = (permission: Permission, source: Source) =>
    permissions.set(permission, [
      ...(permissions.get(permission) ?? []),
      source,
    ]);

  if (admin.length) {
    for (const { name } of PERMISSIONS) add(name, { kind: "admin" });
  }
  for (const g of granted) {
    // A name dropped from the list in code no longer means anything.
    if (!isPermission(g.permission)) continue;
    const base = { roleId: g.roleId, roleName: g.roleName, termId: g.termId };
    if (g.groupId)
      add(g.permission, { kind: "group", ...base, groupId: g.groupId });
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
    else if (!admin.length) {
      takenAway.set(o.permission, [
        ...(takenAway.get(o.permission) ?? []),
        source,
      ]);
    }
  }
  // Taking away wins over adding, even from another position they hold.
  for (const permission of takenAway.keys()) permissions.delete(permission);

  return {
    memberId,
    isAdmin: admin.length > 0,
    groupIds,
    positionIds,
    onExecutiveBoard: held.some((h) => h.onBoard),
    accountTypeId,
    accountTypeIds,
    permissions,
    takenAway,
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
