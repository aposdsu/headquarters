import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { forgetAuthor } from "../../blog/remove.ts";
import { now } from "../../clock.ts";
import {
  accounts,
  admins,
  grants,
  groupEmailSkipped,
  invitations,
  members,
  profileAnswers,
  terms,
} from "../../db/schema.ts";
import { forgetStoppedDriver } from "../../carpools.ts";
import { holdDues } from "../../dues.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../../members/name.ts";
import { forgetMember } from "../../members/forget.ts";
import { accountDeleted } from "../../messages/access.ts";
import { removeFromChapter, unendedTermIds } from "../../members/removal.ts";
import { can } from "../../permissions/check.ts";
import { cancelEmailChange } from "../../email-change.ts";
import { forgetGoogleCalendar } from "../google-calendar.ts";
import { defineAction, Forbidden, NotFound } from "../define.ts";
import { leaveUpcomingEvents } from "../waitlist.ts";
import { removePhotoFiles } from "./member-photo.ts";

/**
 * Deletes a member's account: they're removed from the chapter (unless they
 * already are), their sign-in account goes, and every personal detail with it
 * (contact details, birthday, pronouns, profile answers, photo, Google
 * connection), what they wrote, and every setting that chose them
 * (server/members/forget.ts). Only the name as shown stays, so past events and
 * credit still say who it was. It can't be undone.
 */
export const deleteAccount = defineAction({
  name: "members.delete-account",
  input: z.object({ memberId: z.uuid() }),
  permission: "delete-an-account",
  feature: "remove-members",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    // Nobody deletes themself: the menu never offers it on their own record.
    if (input.memberId === actor.memberId) throw new Forbidden();
    // Someone already removed may still have places from before.
    await leaveUpcomingEvents(tx, input.memberId);
    const [member] = await tx
      .select({
        ...memberNameColumns,
        accountId: members.accountId,
        removedAt: members.removedAt,
        deletedAt: members.deletedAt,
      })
      .from(members)
      .where(eq(members.id, input.memberId))
      .for("update");
    if (!member) throw new NotFound("That member");
    const name = memberName(member);
    // Already deleted (a second tab, say): nothing changes.
    if (member.deletedAt) return { id: member.id, name, changed: false };
    if (!member.removedAt) await removeFromChapter(tx, member, actor.memberId);
    await forgetStoppedDriver(tx, member.id);
    await holdDues(tx, member.id);
    await forgetMember(tx, member, actor.memberId);
    await forgetGoogleCalendar(tx, member);
    await removePhotoFiles(tx, member.id, actor.memberId, "Account deleted");
    await forgetAuthor(tx, member.id, actor.memberId);
    await cancelEmailChange(tx, member.id);
    await tx
      .delete(profileAnswers)
      .where(eq(profileAnswers.memberId, member.id));
    await tx.delete(invitations).where(eq(invitations.memberId, member.id));
    // Which group emails couldn't reach them; each email keeps its counts.
    await tx
      .delete(groupEmailSkipped)
      .where(eq(groupEmailSkipped.memberId, member.id));
    // They can never use a permission again, so none stays listed: the admin
    // role, and roles given to them alone in terms that haven't ended.
    await tx.delete(admins).where(eq(admins.memberId, member.id));
    const termIds = await unendedTermIds(tx);
    if (termIds.length > 0) {
      await tx
        .delete(grants)
        .where(
          and(eq(grants.memberId, member.id), inArray(grants.termId, termIds)),
        );
    }
    // Its sessions, sign-in methods and two-step secret go with it.
    if (member.accountId) {
      await tx.delete(accounts).where(eq(accounts.id, member.accountId));
    }
    await tx
      .update(members)
      .set({
        // The name as everyone saw it stays; the full first and middle names
        // behind it don't.
        firstName: shownFirstName(member),
        preferredFirstName: null,
        middleName: null,
        pronouns: null,
        email: null,
        emailBouncedAt: null,
        emailWorkingSince: null,
        phone: null,
        birthdayMonth: null,
        birthdayDay: null,
        onboardingStep: null,
        accountId: null,
        deletedAt: now(),
        deletedByMemberId: actor.memberId,
      })
      .where(eq(members.id, member.id));
    await accountDeleted(tx, member.id);
    return { id: member.id, name, changed: true };
  },
  // Only the name: nothing deleted is written down again here.
  audit: (_input, member) =>
    member.changed
      ? {
          summary: "Deleted a member's account",
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});
