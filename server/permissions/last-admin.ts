import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { InvalidInput } from "../actions/define.ts";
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
import { loadMemberNames } from "../members/name.ts";
import { audiences, holderKey } from "../roles.ts";

// HQ never leaves the chapter with nobody who can change permissions: no
// admin, and nobody given "Change permissions" through a role today. Every
// action that could take that away from someone runs its change through
// keepSomeoneWhoCanChangePermissions.

export const lastAdminMessage = (name: string) =>
  `HQ can't do this. ${name} is the only person who can change permissions.\nMake someone else an admin first.`;

/**
 * Everyone who can change permissions today: the admins, and whoever a grant
 * of a role holding "Change permissions" reaches in a term that includes
 * today. Someone whose password was reset can't sign in until they set a new
 * one, so they don't count.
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
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(
      and(
        inArray(members.id, [...people]),
        isNotNull(accounts.passwordResetForcedAt),
      ),
    );
  for (const { id } of lockedOut) people.delete(id);
  return people;
}

/**
 * Makes the change, then undoes it with the last-admin refusal when it left
 * nobody who can change permissions. Call it inside the action's
 * transaction, around everything the action changes.
 */
export async function keepSomeoneWhoCanChangePermissions<T>(
  tx: Database,
  change: () => Promise<T>,
): Promise<T> {
  // One change like this at a time across HQ: otherwise two admins removing
  // each other at once would each still see the other and both go through.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('last-admin'))`);
  const before = await whoCanChangePermissions(tx);
  const result = await change();
  if (before.size > 0 && (await whoCanChangePermissions(tx)).size === 0) {
    const [first] = before;
    const name = (await loadMemberNames(tx, [first])).get(first)?.name ?? "";
    throw new InvalidInput("", lastAdminMessage(name));
  }
  return result;
}
