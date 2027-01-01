import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import { sentBefore } from "../first-try.ts";
import type { Database } from "../db/index.ts";
import { invitations, members } from "../db/schema.ts";
import { correctedBy } from "../members/address-check.ts";
import { queueInvitationMoved } from "../email-change.ts";
import {
  emailOwner,
  isGoingOut,
  newLink,
  queueInvitationEmail,
  sendAgain,
  sendHeld,
} from "../invitations.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import { stopSharingWith } from "../calendar-sharing.ts";
import { addressesToStopSharing } from "../members/addresses.ts";
import { lockMembers } from "../members/lock.ts";
import { hasOtherRecords } from "../members/other-records.ts";
import { countOfficerWork, countResend } from "../officer-limits.ts";
import {
  firstEmailRefused,
  givesPermissions,
} from "../members/sign-in-guard.ts";
import { isOn, isOnForAnyone } from "../features/check.ts";
import { can, loadAccess, type Access } from "../permissions/check.ts";
import {
  accessNow,
  defineAction,
  InvalidInput,
  lockLastAdminCheck,
  NotFound,
} from "./define.ts";
import { insertMember } from "./members.ts";

// Inviting people to join the app: the member's record is made with their
// invitation, and the email with the link goes out through the outbox.

const name = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter a ${what}.`)
    .max(50, `Keep the ${what} to 50 characters or fewer.`);

const email = z
  .string()
  .trim()
  .max(254, "Enter an email address, like name@example.com.")
  .pipe(z.email("Enter an email address, like name@example.com."));

/** Refuses an address another member already has, naming them. */
async function refuseTakenEmail(
  tx: Database,
  address: string,
  exceptMemberId?: string,
) {
  const owner = await emailOwner(tx, address);
  if (!owner || owner.id === exceptMemberId) return;
  throw new InvalidInput(
    "email",
    owner.invitationId
      ? "This email already has an invitation. Resend it from the invitation list."
      : `This email belongs to ${owner.name}.`,
  );
}

/**
 * Holds the record an invitation belongs to, as accepting it does, so
 * accepting, resending and cancelling one happen one after the other.
 */
async function holdInvited(tx: Database, invitationId: string) {
  const [invited] = await tx
    .select({ memberId: invitations.memberId })
    .from(invitations)
    .where(eq(invitations.id, invitationId));
  if (!invited) throw new NotFound("That invitation");
  await lockMembers(tx, [invited.memberId]);
}

/** Invites one person: makes their member record and sends the invitation. */
export const inviteMember = defineAction({
  name: "invitations.invite",
  input: z.object({
    // The new member's id, made once by the form, so a double submit or a
    // retry invites once.
    id: z.uuid().optional(),
    firstName: name("first name"),
    lastName: name("last name"),
    email,
    accountTypeId: z.uuid("Choose a status."),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  permissionGiversCheck: true,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select({ ...memberNameColumns, invitationId: invitations.id })
      .from(members)
      .leftJoin(invitations, eq(invitations.memberId, members.id))
      .where(eq(members.id, id));
    if (existing) {
      // A retry of an invitation that already went out, the name changed since
      // or not. An id that belongs to someone else isn't a retry.
      if (
        !existing.invitationId ||
        ((existing.firstName !== input.firstName ||
          existing.lastName !== input.lastName) &&
          !(await sentBefore(tx, "invitations.invite", actor.memberId, id)))
      ) {
        throw new InvalidInput(
          "id",
          "This form was already used. Reload the page and try again.",
        );
      }
      return { id, name: memberName(existing), sent: false };
    }

    await refuseTakenEmail(tx, input.email);
    const member = await insertMember(tx, { ...input, id });
    const { token, columns } = newLink(actor.memberId);
    const [invitation] = await tx
      .insert(invitations)
      .values({ memberId: id, ...columns })
      .returning({ id: invitations.id });
    await queueInvitationEmail(tx, invitation.id, token);
    return { id, name: memberName(member), sent: true };
  },
  audit: (_input, member) =>
    member.sent
      ? {
          summary: "Invited a member",
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});

/**
 * Sends an invitation again, with a new link. The old one stops working. One
 * that hasn't gone yet is left as it is: it goes by itself.
 */
export const resendInvitation = defineAction({
  name: "invitations.resend",
  input: z.object({ invitationId: z.uuid() }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ tx, actor, input }) => {
    await holdInvited(tx, input.invitationId);
    const [row] = await tx
      .select({
        ...memberNameColumns,
        id: members.id,
        email: members.email,
        bouncedAt: members.emailBouncedAt,
        acceptedAt: invitations.acceptedAt,
        notSentReason: invitations.notSentReason,
        invitation: {
          id: invitations.id,
          tokenHash: invitations.tokenHash,
          sentAt: invitations.sentAt,
          expiresAt: invitations.expiresAt,
        },
      })
      .from(invitations)
      .innerJoin(members, eq(members.id, invitations.memberId))
      .where(eq(invitations.id, input.invitationId));
    if (!row) throw new NotFound("That invitation");
    if (row.acceptedAt) {
      throw new InvalidInput(
        "invitationId",
        `${memberName(row)} already accepted this invitation.`,
      );
    }
    if (!row.email || row.bouncedAt) {
      throw new InvalidInput(
        "invitationId",
        `Fix ${shownFirstName(row)}'s email first, then send the invitation again.`,
      );
    }
    const person = { id: row.id, name: memberName(row) };
    // Another would only send them the same email later.
    if (await isGoingOut(tx, row.invitation)) {
      return { ...person, goingOut: true, first: false };
    }
    // Sending a held invitation is its first send, not a repeat.
    const first = row.notSentReason === "held";
    if (!first) await countResend(tx, input.invitationId);
    await sendAgain(tx, input.invitationId, actor.memberId);
    return { ...person, goingOut: false, first };
  },
  audit: (_input, member) =>
    member.goingOut
      ? null
      : {
          summary: member.first
            ? "Sent an invitation"
            : "Sent an invitation again",
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        },
});

/**
 * Saves a corrected address for someone who hasn't accepted, clears its
 * bouncing mark, sends a new invitation to it and tells the old address. For
 * someone who can change permissions, it takes someone else who can.
 */
export const changeInvitationEmail = defineAction({
  name: "invitations.change-email",
  input: z.object({ memberId: z.uuid(), email }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ tx, actor, input }) => {
    await lockLastAdminCheck(tx);
    const access = await accessNow(tx, actor, "invite-and-import-members");
    await lockMembers(tx, [input.memberId]);
    const [row] = await tx
      .select({
        ...memberNameColumns,
        id: members.id,
        email: members.email,
        bouncedAt: members.emailBouncedAt,
        invitationId: invitations.id,
        sentAt: invitations.sentAt,
        expiresAt: invitations.expiresAt,
        acceptedAt: invitations.acceptedAt,
      })
      .from(members)
      .innerJoin(invitations, eq(invitations.memberId, members.id))
      .where(eq(members.id, input.memberId));
    if (!row) throw new NotFound("That invitation");
    if (row.acceptedAt) {
      throw new InvalidInput(
        "email",
        `${memberName(row)} already accepted their invitation.`,
      );
    }
    const refused = await firstEmailRefused(tx, access, {
      id: row.id,
      firstName: shownFirstName(row),
    });
    if (refused) throw new InvalidInput("email", refused);
    await refuseTakenEmail(tx, input.email, row.id);
    const changed = row.email?.toLowerCase() !== input.email.toLowerCase();
    const told = await queueInvitationMoved(tx, {
      memberId: row.id,
      byMemberId: actor.memberId,
      invitationId: row.invitationId,
      from: row,
      newEmail: input.email,
    });
    if (told) await countOfficerWork(tx, "sign-in-emails", actor.memberId);
    if (!changed) await countResend(tx, row.invitationId);
    await tx
      .update(members)
      .set({
        email: input.email,
        emailBouncedAt: null,
        // Late notices about another address don't name this one.
        emailWorkingSince: changed ? null : now(),
        ...(changed && { emailCorrectedByMemberId: correctedBy(access) }),
      })
      .where(eq(members.id, row.id));
    await sendAgain(tx, row.invitationId, actor.memberId);
    return { id: row.id, name: memberName(row) };
  },
  audit: (_input, member) => ({
    summary: "Changed an invited member's email and sent a new invitation",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/** What to do about someone whose invitation can't be cancelled, if anything can. */
async function insteadOf(tx: Database, access: Access, first: string) {
  if (!(await isOnForAnyone(tx, "remove-members"))) return "";
  return can(access, "remove-members") &&
    (await isOn(tx, "remove-members", access))
    ? " Use Remove from chapter in the Members tab instead."
    : ` Ask an admin to remove ${first} from the chapter.`;
}

/**
 * Cancels an invitation sent by mistake: the record made for it is deleted, and
 * with it the link and any email still to go. Refused once they've accepted, or
 * when the record holds anything else: that member is removed instead, which
 * keeps their history.
 */
export const cancelInvitation = defineAction({
  name: "invitations.cancel",
  input: z.object({ invitationId: z.uuid() }),
  permission: "invite-and-import-members",
  feature: "invitations",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    await holdInvited(tx, input.invitationId);
    const [row] = await tx
      .select({
        ...memberNameColumns,
        id: members.id,
        accountId: members.accountId,
        removedAt: members.removedAt,
        acceptedAt: invitations.acceptedAt,
      })
      .from(invitations)
      .innerJoin(members, eq(members.id, invitations.memberId))
      .where(eq(invitations.id, input.invitationId));
    // Someone removed from the chapter is on the Removed tab instead.
    if (!row || row.removedAt) throw new NotFound("That invitation");
    const name = memberName(row);
    if (row.acceptedAt) {
      throw new InvalidInput("", `${name} already accepted this invitation.`);
    }
    // Whom a system admin invited as an admin isn't one until they accept, so
    // the check on who can change permissions doesn't see them.
    const access = await loadAccess(tx, actor.memberId);
    const first = shownFirstName(row);
    if (
      (await givesPermissions(tx, row.id)) &&
      !can(access, "change-permissions")
    ) {
      throw new InvalidInput(
        "",
        `Only someone who can change permissions can cancel ${first}'s invitation, because ${first} will be able to change them.\nAsk an admin to do it.`,
      );
    }
    if (row.accountId || (await hasOtherRecords(tx, row.id))) {
      throw new InvalidInput(
        "",
        `${name} has other records in the app.${await insteadOf(tx, access, first)}`,
      );
    }
    await stopSharingWith(tx, await addressesToStopSharing(tx, row));
    await tx.delete(members).where(eq(members.id, row.id));
    return { id: row.id, name };
  },
  audit: (_input, member) => ({
    summary: "Cancelled an invitation",
    // Their record is gone, though they never had an account to delete.
    verb: "deleted" as const,
    change: { field: "Invitation" },
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/**
 * Sends every invitation an import or an update held, to each person with a
 * good email. The ones without an email stay held until one is added.
 */
export const sendHeldInvitations = defineAction({
  name: "invitations.send-held",
  input: z.object({}),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ tx, actor }) => {
    return { id: randomUUID(), ...(await sendHeld(tx, actor.memberId)) };
  },
  audit: (_input, result) =>
    result.sent === 0
      ? null
      : {
          summary: "Sent the held invitations",
          recordType: "import",
          recordId: result.id,
          recordName: `${result.sent} ${result.sent === 1 ? "invitation" : "invitations"}`,
        },
});
