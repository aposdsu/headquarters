import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  grants,
  groups,
  members,
  positionHolders,
  positionOverrides,
  positions,
  roles,
  terms,
} from "./db/schema.ts";
import { heldThroughBreaks, loadReach } from "./audience.ts";
import { loadLeaders } from "./group-members.ts";
import { loadMemberNames, type MemberName } from "./members/name.ts";
import { loadRoster } from "./members/roster.ts";
import { isPermission, type Permission } from "./permissions/list.ts";
import { loadPositionNames } from "./position-names.ts";
import { heldEver } from "./position-removal.ts";
import { openTerms, positionsThen } from "./position-terms.ts";
import type { ProfileViewer } from "./profile-fields.ts";
import { allIn } from "./in-turn.ts";

// What Groups and positions reads. A deleted group or position is left out
// of everything here; its holders' rows stay, so past terms keep their record.
// Who is an officer comes only from the group marked as the executive board,
// never from a group's or position's name.

export type GroupRow = {
  id: string;
  name: string;
  isExecutiveBoard: boolean;
  isTesters: boolean;
  /** The position that leads it now; null for nobody. */
  ledBy?: string | null;
  positions: {
    id: string;
    name: string;
    /** Its name where its group isn't shown, as `loadPositionNames` has it. */
    called: string;
    holderIds: string[];
  }[];
};

/** Every group with its positions and their holders in that term, the executive board first, then by name. */
export async function listGroups(
  db: Database,
  termId: string | null,
): Promise<GroupRow[]> {
  const [groupRows, positionRows, held, called, leaders] = await allIn(db, [
    async () =>
      db
        .select({
          id: groups.id,
          name: groups.name,
          isExecutiveBoard: groups.isExecutiveBoard,
          isTesters: groups.isTesters,
        })
        .from(groups)
        .where(isNull(groups.deletedAt))
        .orderBy(desc(groups.isExecutiveBoard), asc(groups.name)),
    async () =>
      db
        .select({
          id: positions.id,
          name: positions.name,
          groupId: positions.groupId,
        })
        .from(positions)
        .where(isNull(positions.deletedAt))
        .orderBy(asc(positions.name)),
    async () =>
      termId
        ? db
            .select({
              positionId: positionHolders.positionId,
              memberId: positionHolders.memberId,
            })
            .from(positionHolders)
            .where(eq(positionHolders.termId, termId))
        : [],
    async () => loadPositionNames(db, { deleted: false }),
    async () => loadLeaders(db),
  ]);
  const holders = Map.groupBy(held, (h) => h.positionId);
  const byGroup = Map.groupBy(positionRows, (p) => p.groupId);
  return groupRows.map((g) => ({
    ...g,
    ledBy: leaders.get(g.id) ?? null,
    positions: (byGroup.get(g.id) ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      called: called.get(p.id) ?? p.name,
      holderIds: (holders.get(p.id) ?? []).map((h) => h.memberId),
    })),
  }));
}

/**
 * Members holding a position in the executive board group in that term, whatever
 * it's called. A term that's over goes by what it kept, disabled positions
 * included.
 */
export async function officerIds(
  db: Database,
  termId: string,
): Promise<string[]> {
  if (!(await openTerms(db)).some((t) => t.id === termId)) {
    const held = await db
      .select({
        memberId: positionHolders.memberId,
        positionId: positionHolders.positionId,
      })
      .from(positionHolders)
      .where(eq(positionHolders.termId, termId));
    const then = await positionsThen(db);
    return [
      ...new Set(
        held
          .filter((h) => then(h.positionId, termId).officers)
          .map((h) => h.memberId),
      ),
    ];
  }
  const rows = await db
    .selectDistinct({ memberId: positionHolders.memberId })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .where(
      and(
        eq(positionHolders.termId, termId),
        eq(groups.isExecutiveBoard, true),
        isNull(groups.deletedAt),
        isNull(positions.deletedAt),
      ),
    );
  return rows.map((r) => r.memberId);
}

/** Positions with nobody in that term. */
export async function emptyPositions(
  db: Database,
  termId: string,
): Promise<{ id: string; name: string; groupId: string }[]> {
  return (await listGroups(db, termId)).flatMap((g) =>
    g.positions
      .filter((p) => p.holderIds.length === 0)
      .map((p) => ({ id: p.id, name: p.name, groupId: g.id })),
  );
}

/** Who would stop and start being an officer in that term if this group were the executive board. */
export async function executiveBoardChange(
  db: Database,
  groupId: string,
  termId: string,
): Promise<{ stopIds: string[]; startIds: string[] }> {
  const [now, after] = await allIn(db, [
    async () => officerIds(db, termId),
    async () =>
      db
        .selectDistinct({ memberId: positionHolders.memberId })
        .from(positionHolders)
        .innerJoin(positions, eq(positions.id, positionHolders.positionId))
        .where(
          and(
            eq(positionHolders.termId, termId),
            eq(positions.groupId, groupId),
            isNull(positions.deletedAt),
          ),
        ),
  ]);
  const next = new Set(after.map((r) => r.memberId));
  const current = new Set(now);
  return {
    stopIds: now.filter((id) => !next.has(id)),
    startIds: [...next].filter((id) => !current.has(id)),
  };
}

/** Holders in that term and later terms, and grants naming the position. */
export async function positionDeleteImpact(
  db: Database,
  positionId: string,
  termId: string,
): Promise<{ holders: number; grants: number }> {
  const detail = await deleteDetail(db, [positionId], termId);
  return { holders: detail.holders.length, grants: detail.grants.length };
}

/**
 * What deleting these positions changes, by name: the people holding them in
 * that term or later, and the grants naming them (or the group, when given).
 * `held` when anyone was ever on record in them.
 */
export async function deleteDetail(
  db: Database,
  positionIds: string[],
  termId: string,
  groupId?: string,
): Promise<{ holders: MemberName[]; grants: string[]; held: boolean }> {
  const [start] = await db
    .select({ startsOn: terms.startsOn })
    .from(terms)
    .where(eq(terms.id, termId));
  const [held, granted] = await allIn(db, [
    async () =>
      start
        ? db
            .selectDistinct({ memberId: positionHolders.memberId })
            .from(positionHolders)
            .innerJoin(terms, eq(terms.id, positionHolders.termId))
            .where(
              and(
                inArray(positionHolders.positionId, positionIds),
                gte(terms.startsOn, start.startsOn),
              ),
            )
        : [],
    async () =>
      db
        .select({ name: roles.name })
        .from(grants)
        .innerJoin(roles, eq(roles.id, grants.roleId))
        .where(
          groupId
            ? or(
                inArray(grants.positionId, positionIds),
                eq(grants.groupId, groupId),
              )
            : inArray(grants.positionId, positionIds),
        )
        .orderBy(asc(roles.name)),
  ]);
  const names = await loadMemberNames(
    db,
    held.map((h) => h.memberId),
  );
  return {
    holders: [...names.values()].sort((a, b) => a.name.localeCompare(b.name)),
    grants: granted.map((g) => g.name),
    held: (await heldEver(db, positionIds)).size > 0,
  };
}

export type PositionOverride = {
  id: string;
  permission: Permission;
  effect: "add" | "take-away";
  setBy: { id: string; name: string } | null;
  setAt: Date;
};

/** A position's overrides, oldest first, with who set each and when. */
export async function listPositionOverrides(
  db: Database,
  positionId: string,
): Promise<PositionOverride[]> {
  const rows = await db
    .select()
    .from(positionOverrides)
    .where(eq(positionOverrides.positionId, positionId))
    .orderBy(asc(positionOverrides.setAt), asc(positionOverrides.id));
  const names = await loadMemberNames(
    db,
    rows.flatMap((r) => (r.setByMemberId ? [r.setByMemberId] : [])),
  );
  return rows.flatMap((r) => {
    // A name dropped from the list in code no longer means anything.
    if (!isPermission(r.permission)) return [];
    const by = r.setByMemberId ? names.get(r.setByMemberId) : undefined;
    return [
      {
        id: r.id,
        permission: r.permission,
        effect: r.effect,
        setBy: by ? { id: by.id, name: by.name } : null,
        setAt: r.setAt,
      },
    ];
  });
}

export type PickerMember = MemberName & {
  detail: string;
  statusId: string | null;
  photoUrl: string | null;
};

/**
 * The people the holders picker offers: everyone with an HQ account, by
 * name, each with their PNM class and status ("Fall 2025 · Active"). With
 * `withoutAccount`, everyone on the roster, as an organiser signing people
 * up offers.
 */
export async function pickerMembers(
  db: Database,
  viewer: ProfileViewer,
  { withoutAccount = false } = {},
): Promise<PickerMember[]> {
  const [roster, withAccount] = await allIn(db, [
    async () => loadRoster(db, viewer),
    async () =>
      db
        .select({ id: members.id })
        .from(members)
        .where(sql`${members.accountId} is not null`),
  ]);
  const ids = new Set(withAccount.map((m) => m.id));
  // ponytail: no "Alumni" heading yet.
  return roster.members
    .filter((m) => withoutAccount || ids.has(m.id))
    .map((m) => ({
      id: m.id,
      name: m.name,
      firstName: m.firstName,
      lastName: m.lastName,
      pronouns: m.pronouns,
      initials: m.initials,
      detail: [m.pnmClass, m.status?.name].filter(Boolean).join(" · "),
      statusId: m.status?.id ?? null,
      photoUrl: m.photoUrl,
    }));
}

/**
 * Who has each position now, who's in each group by holding one of its
 * positions, and who leads each group: what the questions about leaders are
 * worked out from.
 */
export async function leading(db: Database) {
  const reach = await loadReach(db, ...(await heldThroughBreaks(db)));
  const leaders = await loadLeaders(db);
  const holders = (positionId: string | null | undefined) => [
    ...(reach.members.get(`position:${positionId}`) ?? []),
  ];
  const own = (groupId: string) =>
    new Set(
      [...reach.groupOf].flatMap(([positionId, group]) =>
        group === groupId ? holders(positionId) : [],
      ),
    );
  return { leaders, holders, own };
}

export type Leading = Awaited<ReturnType<typeof leading>>;

/**
 * Who would start and stop being part of a group if this position led it, or
 * nobody did. Whoever holds a position in the group is part of it either way.
 */
export function leaderChange(
  { leaders, holders, own }: Leading,
  groupId: string,
  positionId: string | null,
): { startIds: string[]; stopIds: string[] } {
  const inIt = own(groupId);
  const before = holders(leaders.get(groupId));
  const after = holders(positionId);
  return {
    startIds: after.filter((id) => !inIt.has(id) && !before.includes(id)),
    stopIds: before.filter((id) => !inIt.has(id) && !after.includes(id)),
  };
}
