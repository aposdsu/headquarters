import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import { accounts, invitations, members } from "../../db/schema.ts";
import { isOn } from "../../features/check.ts";
import {
  invitationMayHaveReached,
  keepOrReplaceLink,
  sendAgain,
} from "../../invitations.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../../members/name.ts";
import {
  emailHeld,
  firstEmailRefused,
  givesPermissions,
} from "../../members/sign-in-guard.ts";
import { correctedBy } from "../../members/address-check.ts";
import { isStillInvited } from "../../members/email-bounces.ts";
import { can } from "../../permissions/check.ts";
import { countOfficerWork, countResend } from "../../officer-limits.ts";
import {
  addressTaken,
  matchRecordToSignIn,
  queueInvitationMoved,
  newEmailInput,
  startEmailChange,
} from "../../email-change.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  accessNow,
  lockLastAdminCheck,
} from "../define.ts";
import { notDeleted } from "./member-input.ts";

/**
 * An officer changing a member's email. For someone who signs in, it's their
 * sign-in email too, so nothing switches yet: the app emails a link to the new
 * address and tells the old one at once (with "force a password reset",
 * behind its switch), but never for someone who can change permissions, nor
 * within a day of their two-step sign-in being reset. The address they already
 * sign in with needs no link: it only puts a record that differs right. For
 * someone who doesn't sign in yet, it saves the corrected address and clears
 * its bouncing mark, so email to it resumes; saving the same address again
 * clears the mark too. If they can change permissions, it takes someone else
 * who can. When an invitation had gone to the old address, it's told.
 */
export const changeMemberEmail = defineAction({
  name: "members.change-email",
  input: z.object({
    memberId: z.uuid(),
    email: newEmailInput,
  }),
  // Which permission depends on whether the member signs in; checked in run.
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    await lockLastAdminCheck(tx);
    const access = await accessNow(tx, actor);
    const [target] = await tx
      .select({
        ...memberNameColumns,
        accountEmail: accounts.email,
        recordEmail: members.email,
        bouncedAt: members.emailBouncedAt,
        twoStepResetAt: accounts.twoStepResetAt,
      })
      .from(members)
      .leftJoin(accounts, eq(accounts.id, members.accountId))
      .where(notDeleted(input.memberId))
      // As lockMembers does for a change made alongside another officer's.
      .for("no key update", { of: members });
    if (target?.accountEmail) {
      // Your own goes through Settings › Account, which asks for your
      // password, checks Google sign-in and tells the old address.
      if (target.id === actor.memberId) throw new Forbidden();
      if (!can(access, "force-a-password-reset")) throw new Forbidden();
      if (!(await isOn(tx, "force-password-reset", access))) {
        throw new NotFound("That member");
      }
      if (await givesPermissions(tx, target.id)) throw new Forbidden();
      const wanted = input.email.toLowerCase();
      const same = wanted === target.accountEmail.toLowerCase();
      if (same && target.recordEmail?.toLowerCase() === wanted) {
        throw new InvalidInput("email", "That's already their email.");
      }
      if (await addressTaken(tx, input.email, target.id)) {
        throw new InvalidInput("email", "Another account uses that address.");
      }
      if (same) {
        await matchRecordToSignIn(tx, target.id, target.accountEmail);
        return {
          id: target.id,
          name: memberName(target),
          waiting: false,
          invited: false,
        };
      }
      const held = await emailHeld(
        tx,
        shownFirstName(target),
        target.twoStepResetAt,
      );
      if (held) throw new InvalidInput("email", held);
      await countOfficerWork(tx, "sign-in-emails", actor.memberId);
      await startEmailChange(tx, {
        memberId: target.id,
        email: input.email,
        byMemberId: actor.memberId,
      });
      return {
        id: target.id,
        name: memberName(target),
        waiting: true,
        invited: false,
      };
    }
    if (!can(access, "edit-member-details")) throw new Forbidden();
    if (!target) throw new NotFound("That member");
    const refused = await firstEmailRefused(tx, access, {
      id: target.id,
      firstName: shownFirstName(target),
    });
    if (refused) throw new InvalidInput("email", refused);
    const [taken] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(
        and(
          sql`lower(${members.email}) = ${input.email.toLowerCase()}`,
          ne(members.id, input.memberId),
        ),
      );
    if (taken) {
      throw new InvalidInput(
        "email",
        `This email belongs to ${memberName(taken)}.`,
      );
    }
    const changed =
      target.recordEmail?.toLowerCase() !== input.email.toLowerCase();
    const [member] = await tx
      .update(members)
      .set({
        email: input.email,
        emailBouncedAt: null,
        // Late notices about another address don't name this one.
        emailWorkingSince: changed ? null : now(),
        ...(changed && { emailCorrectedByMemberId: correctedBy(access) }),
      })
      .where(eq(members.id, input.memberId))
      .returning(memberNameColumns);
    if (!member) throw new NotFound("That member");
    // Someone who hasn't accepted their invitation, such as a person imported
    // without an email, is invited at the address just saved, but only for an
    // officer who has invitations switched on: the switch is what stops the app
    // emailing real people before launch.
    const [pending] = await tx
      .select({
        id: invitations.id,
        sentAt: invitations.sentAt,
        expiresAt: invitations.expiresAt,
        tokenHash: invitations.tokenHash,
        notSentReason: invitations.notSentReason,
      })
      .from(invitations)
      .where(
        and(
          eq(invitations.memberId, input.memberId),
          isNull(invitations.acceptedAt),
        ),
      );
    // One an import or an update held stays held until an officer sends it.
    const held = pending?.notSentReason === "held";
    const invited =
      !!pending && !held && (await isOn(tx, "invitations", access));
    if (pending && !held) {
      const reached =
        changed &&
        target.recordEmail !== null &&
        (await invitationMayHaveReached(tx, pending, target.recordEmail));
      const told = await queueInvitationMoved(tx, {
        memberId: member.id,
        byMemberId: actor.memberId,
        invitationId: pending.id,
        from: {
          email: target.recordEmail,
          bouncedAt: target.bouncedAt,
          sentAt: pending.sentAt,
          expiresAt: pending.expiresAt,
        },
        newEmail: input.email,
      });
      if (told) await countOfficerWork(tx, "sign-in-emails", actor.memberId);
      if (invited) {
        if (!changed) await countResend(tx, pending.id);
        await sendAgain(tx, pending.id, actor.memberId);
      } else if (changed || target.bouncedAt) {
        await keepOrReplaceLink(tx, pending, {
          reached,
          from: !target.recordEmail
            ? "no-email"
            : changed
              ? "other-address"
              : "same",
        });
      }
    }
    return {
      id: member.id,
      name: memberName(member),
      waiting: false,
      invited,
    };
  },
  // The member's name only, never the address.
  audit: (_input, member) => ({
    summary: member.waiting
      ? "Asked to change a member's sign-in email"
      : "Changed a member's email",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
    change: { field: "Email", withheld: true },
  }),
});

/**
 * An officer saying a bouncing address works, so the app emails it again. What was
 * skipped meanwhile isn't sent. Only an email sent after this can bring the
 * mark back (readBounces). Someone still invited isn't done here: they need
 * the invitation that bounced sent again, and that clears the mark.
 */
export const markEmailWorking = defineAction({
  name: "members.mark-email-working",
  input: z.object({ memberId: z.uuid() }),
  permission: "manage-the-roster",
  feature: "roster",
  run: async ({ tx, input }) => {
    const [member] = await tx
      .select({ ...memberNameColumns, bouncedAt: members.emailBouncedAt })
      .from(members)
      .where(and(notDeleted(input.memberId), isNull(members.removedAt)))
      .for("update");
    if (!member || (await isStillInvited(tx, member.id))) {
      throw new NotFound("That member");
    }
    const changed = member.bouncedAt !== null;
    if (changed) {
      await tx
        .update(members)
        .set({ emailBouncedAt: null, emailWorkingSince: now() })
        .where(eq(members.id, member.id));
    }
    return {
      id: member.id,
      name: memberName(member),
      firstName: shownFirstName(member),
      changed,
    };
  },
  audit: (_input, member) =>
    member.changed
      ? {
          summary: `Marked ${member.name}'s email as working`,
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});
