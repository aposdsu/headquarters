import { z } from "zod";
import type { Database } from "../db/index.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { memberProgress, requirementProgress } from "../progress.ts";
import { currentTerm } from "../requirements.ts";
import { defineRead, Forbidden, NotFound } from "./define.ts";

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
    if (input.memberId !== actor.memberId) await officer(db, actor.memberId);
    const termId = input.termId ?? (await currentTerm(db))?.id;
    if (!termId) throw new NotFound("The current term");
    return memberProgress(db, { memberId: input.memberId, termId });
  },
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
    if (!termId) throw new NotFound("The current term");
    return requirementProgress(db, {
      requirementId: input.requirementId,
      termId,
    });
  },
});

/** Refuses anyone who can't set requirements or add credit by hand. */
async function officer(db: Database, memberId: string) {
  const access = await loadAccess(db, memberId);
  if (!can(access, "set-requirements") && !can(access, "add-credit-by-hand")) {
    throw new Forbidden();
  }
}
