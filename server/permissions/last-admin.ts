import { and, eq, gte, inArray, isNotNull, lte, or } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  admins,
  grants,
  members,
  rolePermissions,
  terms,
} from "../db/schema.ts";
import { audiences, holderKey } from "../roles.ts";

// HQ never leaves the chapter with nobody who can change permissions: no
// admin, and nobody given "Change permissions" through a role today. Every
// action that could take that away from someone sets `lastAdminCheck`
// (actions/define.ts), which compares this before and after its work.

export const lastAdminMessage = (name: string) =>
  `HQ can't do this. ${name} is the only person who can change permissions.\nMake someone else an admin first.`;

/**
 * Everyone who can change permissions today: the admins, and whoever a grant
 * of a role holding "Change permissions" reaches in a term that includes
 * today. Someone whose password was reset can't sign in until they set a new
 * one, and someone removed from the chapter can't sign in at all, so neither
 * counts.
 */
export async function whoCanChangePermissions(
  db: Database,
): Promise<Set<string>> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [adminRows, granted] = await Promise.all([
    db.select({ memberId: admins.memberId }).from(admins),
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
          lte(terms.startsOn, today),
          gte(terms.endsOn, today),
          eq(grants.needsApproval, false),
          eq(rolePermissions.permission, "change-permissions"),
        ),
      ),
  ]);

  const people = new Set(adminRows.map((a) => a.memberId));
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
