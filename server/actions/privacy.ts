import { eq } from "drizzle-orm";
import { z } from "zod";
import { members } from "../db/schema.ts";
import { setRecordVisits } from "../recording.ts";
import { defineAction, NotFound } from "./define.ts";

// Settings › Privacy: whether HQ records the member's visits.
export const setRecordMyVisits = defineAction({
  name: "privacy.record-visits",
  input: z.object({ on: z.boolean() }),
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select({ accountId: members.accountId })
      .from(members)
      .where(eq(members.id, actor.memberId));
    if (!member?.accountId) throw new NotFound("That account");
    await setRecordVisits(tx, member.accountId, input.on);
    return { memberId: actor.memberId };
  },
  audit: (input, { memberId }) => ({
    summary: input.on
      ? "Turned on recording their visits"
      : "Turned off recording their visits",
    recordType: "member",
    recordId: memberId,
    recordName: "Privacy",
  }),
});
