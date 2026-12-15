import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { members } from "../db/schema.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

/**
 * Saves a member's corrected email and clears its bouncing mark (#32), so
 * email to it resumes. Saving the same address again clears the mark too.
 */
export const changeMemberEmail = defineAction({
  name: "members.change-email",
  input: z.object({
    memberId: z.uuid(),
    email: z.email().max(254),
  }),
  permission: "edit-member-details",
  run: async ({ tx, input }) => {
    const [taken] = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          sql`lower(${members.email}) = ${input.email.toLowerCase()}`,
          ne(members.id, input.memberId),
        ),
      );
    // Placeholder copy: DESIGN.md has no words for this yet.
    if (taken) {
      throw new InvalidInput("email", "Another member already has this email.");
    }
    const [member] = await tx
      .update(members)
      .set({ email: input.email, emailBouncedAt: null })
      .where(eq(members.id, input.memberId))
      .returning({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
      });
    if (!member) throw new NotFound("That member");
    return member;
  },
  // The member's name only, never the address.
  audit: (_input, member) => ({
    summary: "Changed a member's email",
    recordType: "member",
    recordId: member.id,
    recordName: `${member.firstName} ${member.lastName}`,
  }),
});
