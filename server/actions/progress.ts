import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { can, loadAccess } from "../permissions/check.ts";
import {
  memberProgress,
  ownProgressSort,
  PROGRESS_SORTS,
  requirementProgress,
  sortProgress,
} from "../progress.ts";
import { currentTerm } from "../requirements.ts";
import { defineAction, defineRead, Forbidden } from "./define.ts";

/**
 * A member's progress (see memberProgress), for the current term when no
 * term is given. Members read their own, in the order they chose; someone
 * else's is for the officers who already open a requirement's pages: those
 * who set requirements or add credit by hand.
 */
export const viewMemberProgress = defineRead({
  input: z.object({ memberId: z.uuid(), termId: z.uuid().optional() }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ db, actor, input }) => {
    const own = input.memberId === actor.memberId;
    if (!own) await officer(db, actor.memberId);
    // With no current term nobody owes anything yet.
    const termId = input.termId ?? (await currentTerm(db))?.id;
    if (!termId) return [];
    const rows = await memberProgress(db, {
      memberId: input.memberId,
      termId,
    });
    return own
      ? sortProgress(rows, await ownProgressSort(db, actor.memberId))
      : rows;
  },
});

/** The order of the member's own progress rows, kept on their account for Home and Requirements. */
export const sortOwnProgress = defineAction({
  name: "progress.sort",
  input: z.object({ sort: z.enum(PROGRESS_SORTS) }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ tx, actor, input }) => {
    const [me] = await tx
      .update(members)
      .set({ progressSort: input.sort })
      .where(eq(members.id, actor.memberId))
      .returning({ id: members.id });
    return { id: me!.id };
  },
  // Only how their own page is sorted changed: nothing for the audit log.
  audit: () => null,
});

/**
 * Everyone's progress on one requirement (see requirementProgress), for the
 * current term when no term is given, for the same officers.
 */
export const viewRequirementProgress = defineRead({
  input: z.object({ requirementId: z.uuid(), termId: z.uuid().optional() }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ db, actor, input }) => {
    await officer(db, actor.memberId);
    const termId = input.termId ?? (await currentTerm(db))?.id;
    return termId
      ? requirementProgress(db, { requirementId: input.requirementId, termId })
      : [];
  },
});

/** Refuses anyone who can't set requirements or add credit by hand. */
async function officer(db: Database, memberId: string) {
  const access = await loadAccess(db, memberId);
  if (!can(access, "set-requirements") && !can(access, "add-credit-by-hand")) {
    throw new Forbidden();
  }
}
