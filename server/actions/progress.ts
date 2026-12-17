import { z } from "zod";
import { can, loadAccess } from "../permissions/check.ts";
import { memberProgress } from "../progress.ts";
import { currentTerm } from "../requirements.ts";
import { defineRead, Forbidden } from "./define.ts";

/**
 * A member's progress (see memberProgress), for the current term when no
 * term is given. Members read their own; someone else's is for the officers
 * who already open a requirement's pages: those who set requirements or add
 * credit by hand.
 */
export const viewMemberProgress = defineRead({
  input: z.object({ memberId: z.uuid(), termId: z.uuid().optional() }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ db, actor, input }) => {
    if (input.memberId !== actor.memberId) {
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
    return termId
      ? memberProgress(db, { memberId: input.memberId, termId })
      : [];
  },
});
