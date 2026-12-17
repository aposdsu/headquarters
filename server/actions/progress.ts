import { eq } from "drizzle-orm";
import { z } from "zod";
import { members } from "../db/schema.ts";
import { can, loadAccess } from "../permissions/check.ts";
import {
  memberProgress,
  ownProgressSort,
  PROGRESS_SORTS,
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
    if (!own) {
      const access = await loadAccess(db, actor.memberId);
      if (
        !can(access, "set-requirements") &&
        !can(access, "add-credit-by-hand")
      ) {
        throw new Forbidden();
      }
    }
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

