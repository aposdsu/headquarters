import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { termIncludes } from "../terms.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  admins,
  grants,
  members,
  positionHolders,
  positionOverrides,
  positions,
  positionTransitions,
  rolePermissions,
  terms,
} from "../db/schema.ts";
import { audiences, holderKey } from "../roles.ts";
import { can, loadAccessOfMany } from "./check.ts";
import type { Permission } from "./list.ts";
import { allIn } from "../in-turn.ts";

// HQ never leaves the chapter with nobody who can change permissions: no
// admin, and nobody given "Change permissions" through a role today. Every
// action that could take that away from someone sets `lastAdminCheck`
// (actions/define.ts), which compares this before and after its work.

export const lastAdminMessage = (name: string) =>
  `The app can't do this. ${name} is the only person who can change permissions.\nMake someone else an admin first.`;

/**
 * Everyone who has the permission today: the admins, and whoever else the
 * permission check says has it (a grant reaching them, or an override on a
 * position they hold, less one taking it away).
 */
export async function holdersOf(
  db: Database,
  permission: Permission,
): Promise<Set<string>> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const termToday = termIncludes(today);
  const [adminRows, granted, addedTo, handedTo] = await allIn(db, [
    async () => db.select({ memberId: admins.memberId }).from(admins),
    async () =>
      db
        .select({
          termId: grants.termId,
          groupId: grants.groupId,
          positionId: grants.positionId,
          accountTypeId: grants.accountTypeId,
          memberId: grants.memberId,
        })
        .from(grants)
        .innerJoin(terms, eq(terms.id, grants.termId))
        .innerJoin(rolePermissions, eq(rolePermissions.roleId, grants.roleId))
        .where(
          and(
            termToday,
            eq(grants.needsApproval, false),
            eq(rolePermissions.permission, permission),
          ),
        ),
    async () =>
      db
        .select({ memberId: positionHolders.memberId })
        .from(positionOverrides)
        .innerJoin(
          positionHolders,
          eq(positionHolders.positionId, positionOverrides.positionId),
        )
        .innerJoin(positions, eq(positions.id, positionHolders.positionId))
        .innerJoin(terms, eq(terms.id, positionHolders.termId))
        .where(
          and(
            termToday,
            isNull(positions.deletedAt),
            eq(positionOverrides.permission, permission),
            eq(positionOverrides.effect, "add"),
          ),
        ),
    // Next term's holders of a position whose transition from today's term
    // has finished hold it today, beyond the term's own holders below.
    async () =>
      db
        .select({ memberId: positionHolders.memberId })
        .from(positionTransitions)
        .innerJoin(terms, eq(terms.id, positionTransitions.fromTermId))
        .innerJoin(
          positionHolders,
          and(
            eq(positionHolders.positionId, positionTransitions.positionId),
            eq(positionHolders.termId, positionTransitions.toTermId),
          ),
        )
        .where(and(termToday, isNotNull(positionTransitions.completedAt))),
  ]);

  const adminIds = new Set(adminRows.map((a) => a.memberId));
  // Everyone who might have it; the permission check decides below.
  const people = new Set([
    ...adminIds,
    ...addedTo.map((a) => a.memberId),
    ...handedTo.map((h) => h.memberId),
  ]);
  const reach = new Map<string, Map<string, string[]>>();
  for (const g of granted) {
    if (g.memberId) {
      people.add(g.memberId);
      continue;
    }
    if (!reach.has(g.termId))
      reach.set(g.termId, await audiences(db, g.termId));
    const holder = g.groupId
      ? { kind: "group" as const, id: g.groupId }
      : g.positionId
        ? { kind: "position" as const, id: g.positionId }
        : { kind: "account-type" as const, id: g.accountTypeId! };
    for (const id of reach.get(g.termId)!.get(holderKey(holder)) ?? []) {
      people.add(id);
    }
  }
  // The one place overrides are applied, so this never disagrees with it.
  const others = [...people].filter((id) => !adminIds.has(id));
  const accessOf = await loadAccessOfMany(db, others);
  for (const id of others) {
    if (!can(accessOf(id), permission)) people.delete(id);
  }
  return people;
}

/**
 * Everyone who can change permissions today. Someone whose password was
 * reset can't sign in until they set a new one, and someone removed from the
 * chapter can't sign in at all, so neither counts.
 */
export async function whoCanChangePermissions(
  db: Database,
): Promise<Set<string>> {
  const people = await holdersOf(db, "change-permissions");
  if (people.size === 0) return people;

  const lockedOut = await db
    .select({ id: members.id })
    .from(members)
    .leftJoin(accounts, eq(accounts.id, members.accountId))
    .where(
      and(
        inArray(members.id, [...people]),
        or(
          isNotNull(accounts.passwordResetForcedAt),
          isNotNull(members.removedAt),
        ),
      ),
    );
  for (const { id } of lockedOut) people.delete(id);
  return people;
}
