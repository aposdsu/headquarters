import { and, asc, count, eq, isNull, type SQL } from "drizzle-orm";
import { heldToday } from "./audience.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  admins,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
} from "./db/schema.ts";
import { loadMemberNames, memberName } from "./members/name.ts";
import { holdsOn } from "./permissions/check.ts";
import { isPermission, PERMISSIONS } from "./permissions/list.ts";
import { loadPositionNames } from "./position-names.ts";
import { groupsOf } from "./group-members.ts";
import { allIn, mapIn } from "./in-turn.ts";

// Roles and grants, read for the Permissions pages. The permission check
// (permissions/check.ts) reads grants on its own; these say what's stored and
// who each grant reaches.

export type HolderKind = "group" | "position" | "account-type" | "member";
export type Holder = { kind: HolderKind; id: string; name: string };

export type RoleRow = {
  id: string;
  name: string;
  /** In HQ's list order. */
  permissions: string[];
  grantCount: number;
};

export type GrantRow = {
  id: string;
  roleId: string;
  roleName: string;
  termId: string;
  termName: string;
  holder: Holder;
};

const listOrder = new Map<string, number>(
  PERMISSIONS.map((p, i) => [p.name, i]),
);
const inListOrder = (names: string[]) =>
  names.sort((a, b) => (listOrder.get(a) ?? 1e9) - (listOrder.get(b) ?? 1e9));

/** Every role by name, with its permissions and how many grants it has in any term. */
export async function listRoles(db: Database): Promise<RoleRow[]> {
  const [rows, perms, counts] = await allIn(db, [
    async () =>
      db
        .select({ id: roles.id, name: roles.name })
        .from(roles)
        .orderBy(asc(roles.name)),
    async () => db.select().from(rolePermissions),
    async () =>
      db
        .select({ roleId: grants.roleId, n: count() })
        .from(grants)
        .groupBy(grants.roleId),
  ]);
  const byRole = Map.groupBy(perms, (p) => p.roleId);
  const grantsOf = new Map(counts.map((c) => [c.roleId, c.n]));
  return rows.map((r) => ({
    ...r,
    // A name dropped from the list in code no longer means anything.
    permissions: inListOrder(
      (byRole.get(r.id) ?? [])
        .map((p) => p.permission)
        .filter((name) => isPermission(name)),
    ),
    grantCount: grantsOf.get(r.id) ?? 0,
  }));
}

export async function getRole(
  db: Database,
  id: string,
): Promise<RoleRow | null> {
  return (await listRoles(db)).find((r) => r.id === id) ?? null;
}

/** A term's grants, by role then by who has it. */
export const listGrants = (db: Database, termId: string) =>
  grantRows(db, eq(grants.termId, termId));

/** A role's grants in every term, newest term first. */
export const roleGrants = (db: Database, roleId: string) =>
  grantRows(db, eq(grants.roleId, roleId));

async function grantRows(db: Database, where: SQL): Promise<GrantRow[]> {
  const rows = await db
    .select({
      id: grants.id,
      roleId: grants.roleId,
      roleName: roles.name,
      termId: grants.termId,
      termName: terms.name,
      startsOn: terms.startsOn,
      groupId: grants.groupId,
      groupName: groups.name,
      positionId: grants.positionId,
      accountTypeId: grants.accountTypeId,
      accountTypeName: accountTypes.name,
      memberId: grants.memberId,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
    })
    .from(grants)
    .innerJoin(roles, eq(roles.id, grants.roleId))
    .innerJoin(terms, eq(terms.id, grants.termId))
    .leftJoin(groups, eq(groups.id, grants.groupId))
    .leftJoin(accountTypes, eq(accountTypes.id, grants.accountTypeId))
    .leftJoin(members, eq(members.id, grants.memberId))
    .where(where);
  const called = await loadPositionNames(db);
  const listed = rows.map((r) => ({
    startsOn: r.startsOn,
    row: {
      id: r.id,
      roleId: r.roleId,
      roleName: r.roleName,
      termId: r.termId,
      termName: r.termName,
      holder: holderOf(r, called),
    },
  }));
  return listed
    .sort(
      (a, b) =>
        b.startsOn.localeCompare(a.startsOn) ||
        a.row.roleName.localeCompare(b.row.roleName) ||
        a.row.holder.name.localeCompare(b.row.holder.name),
    )
    .map((l) => l.row);
}

function holderOf(
  r: {
    groupId: string | null;
    groupName: string | null;
    positionId: string | null;
    accountTypeId: string | null;
    accountTypeName: string | null;
    memberId: string | null;
    firstName: string | null;
    preferredFirstName: string | null;
    lastName: string | null;
  },
  called: Map<string, string>,
): Holder {
  if (r.groupId) return { kind: "group", id: r.groupId, name: r.groupName! };
  if (r.positionId) {
    return {
      kind: "position",
      id: r.positionId,
      name: called.get(r.positionId)!,
    };
  }
  if (r.accountTypeId) {
    return {
      kind: "account-type",
      id: r.accountTypeId,
      name: r.accountTypeName!,
    };
  }
  return {
    kind: "member",
    id: r.memberId!,
    name: memberName({
      firstName: r.firstName!,
      preferredFirstName: r.preferredFirstName,
      lastName: r.lastName!,
    }),
  };
}

export const holderKey = (h: { kind: HolderKind; id: string }) =>
  `${h.kind}:${h.id}`;

/**
 * Who each group, position and account type reaches in a term, keyed by
 * `holderKey`: the holders of its positions, the position's holders, and the
 * members whose type that term is the type or builds on it, as the
 * permission check counts them: in the term that includes today, a position
 * handed over early reaches its next holders. A member reaches only themself.
 */
export async function audiences(
  db: Database,
  termId: string,
): Promise<Map<string, string[]>> {
  const [now, on] = await heldToday(db);
  const day = now === termId ? on.day : undefined;
  const [held, typed, types] = await allIn(db, [
    async () =>
      db
        .select({
          memberId: positionHolders.memberId,
          positionId: positionHolders.positionId,
          groupIds: groupsOf(day ? "now" : "term"),
        })
        .from(positionHolders)
        .innerJoin(positions, eq(positions.id, positionHolders.positionId))
        .innerJoin(terms, eq(terms.id, positionHolders.termId))
        .where(
          and(
            day
              ? holdsOn(db, day)
              : and(
                  eq(positionHolders.termId, termId),
                  eq(positionHolders.recordOnly, false),
                ),
            isNull(positions.deletedAt),
          ),
        ),
    async () =>
      db
        .select({
          memberId: memberAccountTypes.memberId,
          accountTypeId: memberAccountTypes.accountTypeId,
        })
        .from(memberAccountTypes)
        .where(eq(memberAccountTypes.termId, termId)),
    async () =>
      db
        .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
        .from(accountTypes),
  ]);
  const reach = new Map<string, Set<string>>();
  const add = (key: string, memberId: string) =>
    reach.set(key, (reach.get(key) ?? new Set()).add(memberId));
  for (const h of held) {
    for (const id of h.groupIds) add(`group:${id}`, h.memberId);
    add(`position:${h.positionId}`, h.memberId);
  }
  const buildsOn = new Map(types.map((t) => [t.id, t.buildsOnId]));
  for (const m of typed) {
    for (
      let type: string | null | undefined = m.accountTypeId, seen = 0;
      type && seen < types.length;
      type = buildsOn.get(type), seen++
    ) {
      add(`account-type:${type}`, m.memberId);
    }
  }
  return new Map([...reach].map(([k, v]) => [k, [...v]]));
}

/** How many people these grants reach, each counted once, each in its own term. */
export async function coveredCount(
  db: Database,
  rows: { termId: string; holder: { kind: HolderKind; id: string } }[],
): Promise<number> {
  const terms = [...new Set(rows.map((r) => r.termId))];
  const reach = new Map(
    await mapIn(db, terms, async (t) => [t, await audiences(db, t)] as const),
  );
  const people = new Set<string>();
  for (const r of rows) {
    const ids =
      r.holder.kind === "member"
        ? [r.holder.id]
        : (reach.get(r.termId)!.get(holderKey(r.holder)) ?? []);
    for (const id of ids) people.add(id);
  }
  return people.size;
}

export type AdminRow = {
  memberId: string;
  name: string;
  initials: string;
  addedAt: Date;
  /** Null when a system admin (or setup) added them. */
  addedBy: { id: string; name: string } | null;
  /**
   * The system admin who added them, by their name then. Null when a member
   * did, and when it wasn't recorded which system admin it was.
   */
  addedBySystemAdmin: string | null;
};

/** Everyone with the admin role, the longest-standing first. */
export async function listAdmins(db: Database): Promise<AdminRow[]> {
  const rows = await db
    .select({
      memberId: admins.memberId,
      addedByMemberId: admins.addedByMemberId,
      addedBySystemAdmin: admins.addedBySystemAdmin,
      addedAt: admins.addedAt,
    })
    .from(admins)
    .orderBy(asc(admins.addedAt));
  const names = await loadMemberNames(db, [
    ...rows.map((r) => r.memberId),
    ...rows.flatMap((r) => r.addedByMemberId ?? []),
  ]);
  return rows.map((r) => {
    const self = names.get(r.memberId)!;
    const by = r.addedByMemberId ? names.get(r.addedByMemberId) : undefined;
    return {
      memberId: r.memberId,
      name: self.name,
      initials: self.initials,
      addedAt: r.addedAt,
      addedBy: by ? { id: by.id, name: by.name } : null,
      addedBySystemAdmin: r.addedBySystemAdmin,
    };
  });
}
