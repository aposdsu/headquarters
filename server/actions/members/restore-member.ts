import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import {
  accountTypes,
  memberAccountTypes,
  members,
  terms,
} from "../../db/schema.ts";
import { followAccountTypes } from "../../dues-tasks.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";
import { queueResend } from "../../messages/queue.ts";
import { unendedTermIds } from "../../members/removal.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { statusesNotCarried } from "../../term-start.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "../define.ts";
import { recordStatuses } from "../officer-table.ts";

/**
 * A status can be deleted once only removed members have it, so someone coming
 * back can have none left: they get the one chosen in every term that hasn't
 * ended, from someone who may change a member's status. Refuses when theirs is
 * gone and none was chosen. Answers the new status's name, or null when theirs
 * is still there.
 */
async function replaceDeletedStatus(
  tx: Database,
  actor: Actor,
  memberId: string,
  accountTypeId: string | undefined,
): Promise<string | null> {
  const theirs = await tx
    .select({
      termId: memberAccountTypes.termId,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(memberAccountTypes)
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .where(
      and(
        eq(memberAccountTypes.memberId, memberId),
        inArray(memberAccountTypes.termId, await unendedTermIds(tx)),
      ),
    )
    .orderBy(asc(terms.startsOn));
  if (!theirs.length) return null;
  // Held until this commits, so none of them can be deleted meanwhile. Only
  // their keys, so changing what a status builds on doesn't wait for this.
  const types = await tx
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      deletedAt: accountTypes.deletedAt,
    })
    .from(accountTypes)
    .where(
      inArray(accountTypes.id, [
        ...theirs.map((t) => t.accountTypeId),
        ...(accountTypeId ? [accountTypeId] : []),
      ]),
    )
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name))
    .for("key share");
  const typeOf = (id: string | undefined) => types.find((t) => t.id === id);
  const gone = theirs.filter((t) => typeOf(t.accountTypeId)?.deletedAt);
  if (!gone.length) return null;
  if (!can(await loadAccess(tx, actor.memberId), "change-a-members-status")) {
    throw new InvalidInput(
      "",
      `Their status, ${typeOf(gone[0].accountTypeId)!.name}, was deleted, and you can't give them another. Ask an admin to restore them.`,
    );
  }
  const chosen = typeOf(accountTypeId);
  if (!chosen || chosen.deletedAt) {
    throw new InvalidInput("accountTypeId", "Choose a status.");
  }
  for (const { termId } of gone) {
    await recordStatuses(tx, termId, [{ memberId, accountTypeId: chosen.id }]);
  }
  await followAccountTypes(tx, [memberId]);
  return chosen.name;
}

/**
 * Restores a removed member: they can sign in again. The positions and
 * sign-ups removing them ended stay ended.
 */
export const restoreMember = defineAction({
  name: "members.restore",
  input: z.object({
    memberId: z.uuid(),
    /** Their status from now on, when the one they had was deleted. */
    accountTypeId: z.uuid().optional(),
  }),
  permission: "remove-members",
  feature: "remove-members",
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select({
        ...memberNameColumns,
        removedAt: members.removedAt,
        deletedAt: members.deletedAt,
      })
      .from(members)
      .where(eq(members.id, input.memberId))
      // Two people restoring them at once: the second finds it done.
      .for("update");
    if (!member) throw new NotFound("That member");
    // A deleted account has nothing left to sign in with.
    if (member.deletedAt) throw new Forbidden();
    let newStatus: string | null = null;
    if (member.removedAt) {
      await tx
        .update(members)
        .set({ removedAt: null, removedByMemberId: null })
        .where(eq(members.id, member.id));
      // A term that started without them gives them the last status they had.
      const missed = await statusesNotCarried(tx, { memberId: member.id });
      if (missed.length) {
        await tx.insert(memberAccountTypes).values(missed);
        await followAccountTypes(tx, [member.id]);
      }
      newStatus = await replaceDeletedStatus(
        tx,
        actor,
        member.id,
        input.accountTypeId,
      );
      await queueResend(tx, [member.id]);
    }
    return {
      id: member.id,
      name: memberName(member),
      changed: member.removedAt !== null,
      newStatus,
    };
  },
  audit: (_input, member) => {
    if (!member.changed) return null;
    const entry = (summary: string) => ({
      summary,
      recordType: "member",
      recordId: member.id,
      recordName: member.name,
    });
    return [
      entry("Restored a removed member"),
      ...(member.newStatus
        ? [entry(`Changed a member's status to ${member.newStatus}`)]
        : []),
    ];
  },
});
