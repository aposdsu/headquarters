import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { accounts, members } from "../../db/schema.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";
import { removalImpact } from "../../members/removal-impact.ts";
import { removeFromChapter } from "../../members/removal.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { defineAction, defineRead, Forbidden, NotFound } from "../define.ts";
import { leaveUpcomingEvents } from "../waitlist.ts";

/**
 * What removing a member would change, for the confirmations that remove them
 * or delete their account.
 */
export const describeRemoval = defineRead({
  input: z.object({ memberId: z.uuid() }),
  // Removing members or deleting accounts, checked below.
  permission: "any-member",
  feature: "remove-members",
  run: async ({ db, actor, input }) => {
    const access = await loadAccess(db, actor.memberId);
    if (!can(access, "remove-members") && !can(access, "delete-an-account")) {
      throw new Forbidden();
    }
    const [member] = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, input.memberId));
    if (!member) throw new NotFound("That member");
    return removalImpact(db, access, member.id);
  },
});

/**
 * Removes a member from the chapter (removeFromChapter): signed out, unable
 * to sign in, off the roster, with their history kept. Refused for the only
 * person who can change permissions, and for the officer themself.
 */
export const removeMember = defineAction({
  name: "members.remove",
  input: z.object({ memberId: z.uuid() }),
  permission: "remove-members",
  feature: "remove-members",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    // Nobody removes themself: the menu never offers it on their own record.
    if (input.memberId === actor.memberId) throw new Forbidden();
    const [member] = await tx
      .select({
        ...memberNameColumns,
        accountId: members.accountId,
        removedAt: members.removedAt,
      })
      .from(members)
      .where(eq(members.id, input.memberId));
    if (!member) throw new NotFound("That member");
    // Already removed (a second tab, say): nothing changes.
    if (member.removedAt)
      return { id: member.id, name: memberName(member), changed: false };
    await leaveUpcomingEvents(tx, member.id);
    await removeFromChapter(tx, member, actor.memberId);
    return { id: member.id, name: memberName(member), changed: true };
  },
  audit: (_input, member) =>
    member.changed
      ? {
          summary: "Removed a member from the chapter",
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});
