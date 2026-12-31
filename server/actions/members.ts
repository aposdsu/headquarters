import { randomUUID } from "node:crypto";
import { fieldEntries } from "../audit-changes.ts";
import type { AuditChange } from "../audit-record.ts";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { formatPhone, PHONE_REFUSED, readPhone } from "../../lib/phone.ts";
import { queueRebuild } from "../blog/rebuild.ts";
import { forgetAuthor } from "../blog/remove.ts";
import { now } from "../clock.ts";
import { sentBefore } from "../first-try.ts";
import type { Database } from "../db/index.ts";
import {
  FORCE_RESET_ACTION,
  forgetResetLinks,
  queueOfficerResetEmail,
} from "../email/password-reset.ts";
import {
  accountTypes,
  accounts,
  admins,
  blogPosts,
  grants,
  groupEmailSkipped,
  invitations,
  memberAccountTypes,
  members,
  profileAnswers,
  storedFiles,
  terms,
} from "../db/schema.ts";
import { forgetStoppedDriver } from "../carpools.ts";
import { holdDues } from "../dues.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import { isOn } from "../features/check.ts";
import {
  invitationMayHaveReached,
  keepOrReplaceLink,
  sendAgain,
} from "../invitations.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { confirmUpload } from "./files.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import { forgetMember } from "../members/forget.ts";
import {
  emailHeld,
  firstEmailRefused,
  givesPermissions,
} from "../members/sign-in-guard.ts";
import { correctedBy } from "../members/address-check.ts";
import { isStillInvited } from "../members/email-bounces.ts";
import { loadPhotoFiles, photoOwner } from "../members/photos.ts";
import { removalImpact } from "../members/removal-impact.ts";
import { accountDeleted } from "../messages/access.ts";
import { queueResend } from "../messages/queue.ts";
import { removeFromChapter, unendedTermIds } from "../members/removal.ts";
import { can, loadAccess } from "../permissions/check.ts";
import {
  canEdit,
  listProfileFields,
  type ProfileField,
} from "../profile-fields.ts";
import { resetOffer } from "../forced-reset.ts";
import { endGoogleSignIn } from "../google/sign-in.ts";
import { endSessions } from "../sessions.ts";
import { countOfficerWork, countResend } from "../officer-limits.ts";
import { forgetWrongPasswords } from "../sign-in-limits.ts";
import { carryStatusChanges, statusesNotCarried } from "../term-start.ts";
import { termForToday } from "../terms.ts";
import {
  addressTaken,
  cancelEmailChange,
  matchRecordToSignIn,
  queueInvitationMoved,
  newEmailInput,
  startEmailChange,
} from "../email-change.ts";
import { forgetGoogleCalendar } from "./google-calendar.ts";
import {
  defineAction,
  defineRead,
  defineSystemAction,
  Forbidden,
  InvalidInput,
  NotFound,
  accessNow,
  lockLastAdminCheck,
  type Actor,
} from "./define.ts";
import { recordStatuses } from "./officer-table.ts";
import { leaveUpcomingEvents } from "./waitlist.ts";

// Members' records. Adding a member by hand needs
// "Manage the roster"; a member edits their own profile without it.

/** Text a member may leave empty: "" and null both clear it. */
export const optionalText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, tooLong)
    .nullable()
    .transform((v) => v || null);

const name = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter their ${what}.`)
    .max(50, `Keep the ${what} to 50 characters or fewer.`);

/**
 * Makes a member record with their status this term. Refuses when the
 * chapter has no term yet, and with NotFound when the status doesn't exist.
 * The caller checks the email isn't taken.
 */
export async function insertMember(
  tx: Database,
  input: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    accountTypeId: string;
  },
) {
  const term = await termForToday(tx);
  if (!term) {
    throw new InvalidInput(
      "accountTypeId",
      "Add a term first, in Settings › Terms.",
    );
  }
  const [type] = await tx
    .select({ id: accountTypes.id })
    .from(accountTypes)
    .where(
      and(
        eq(accountTypes.id, input.accountTypeId),
        isNull(accountTypes.deletedAt),
      ),
    );
  if (!type) throw new NotFound("That status");
  const [member] = await tx
    .insert(members)
    .values({
      id: input.id,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
    })
    .returning(memberNameColumns);
  await tx.insert(memberAccountTypes).values({
    memberId: input.id,
    termId: term.id,
    accountTypeId: type.id,
  });
  await carryStatusChanges(tx, term.id, [
    { memberId: input.id, from: undefined, to: type.id },
  ]);
  await followAccountTypes(tx, [input.id]);
  return member;
}

/** Adds a member by hand, with their status this term. */
export const addMember = defineAction({
  name: "members.add",
  input: z.object({
    // The new member's id, made once by the form, so a double submit or a
    // retry adds one member.
    id: z.uuid().optional(),
    firstName: name("first name"),
    lastName: name("last name"),
    email: z
      .union([
        z.literal(""),
        z
          .string()
          .trim()
          .max(254, "Enter an email address, like name@example.com.")
          .pipe(z.email("Enter an email address, like name@example.com.")),
      ])
      .nullable()
      .optional()
      .transform((v) => v || null),
    accountTypeId: z.uuid("Choose a status."),
  }),
  permission: "manage-the-roster",
  feature: "roster",
  permissionGiversCheck: true,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, id));
    if (existing) {
      // A retry of a save that already went through, the name changed since or
      // not. An id that belongs to someone else isn't a retry.
      if (
        (existing.firstName !== input.firstName ||
          existing.lastName !== input.lastName) &&
        !(await sentBefore(tx, "members.add", actor.memberId, id))
      ) {
        throw new InvalidInput(
          "id",
          "This form was already used. Reload the page and try again.",
        );
      }
      return { id, name: memberName(existing), added: false };
    }

    if (input.email) {
      const [taken] = await tx
        .select(memberNameColumns)
        .from(members)
        .where(sql`lower(${members.email}) = lower(${input.email})`);
      if (taken) {
        throw new InvalidInput(
          "email",
          `This email belongs to ${memberName(taken)}.`,
        );
      }
    }

    const member = await insertMember(tx, { ...input, id });
    return { id, name: memberName(member), added: true };
  },
  audit: (_input, member) =>
    member.added
      ? {
          summary: "Added a member by hand",
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});

const PRONOUNS_TOO_LONG = "Keep your pronouns to 40 characters or fewer.";

/**
 * A member whose details can change. Deleting an account empties them, so a
 * page left open since can't put any back.
 */
const notDeleted = (memberId: string) =>
  and(eq(members.id, memberId), isNull(members.deletedAt));

/** A corrected name: "Enter a first name." reads right to its owner too. */
const correctedName = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter a ${what}.`)
    .max(50, `Keep the ${what} to 50 characters or fewer.`);

/**
 * What keeps a copy of the name the app shows for a member: their sign-in account,
 * and the blog's public files while they have a public post. Everything else
 * reads it from the member. What was already sent keeps the name of the time.
 */
async function followNewName(tx: Database, memberId: string) {
  const [member] = await tx
    .select({ ...memberNameColumns, accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  if (member?.accountId) {
    await tx
      .update(accounts)
      .set({ name: memberName(member) })
      .where(eq(accounts.id, member.accountId));
  }
  const isPublic = and(
    eq(blogPosts.authorMemberId, memberId),
    eq(blogPosts.state, "published"),
    eq(blogPosts.readers, "public"),
  );
  if (await tx.$count(blogPosts, isPublic)) await queueRebuild(tx);
}

/**
 * Changes what a member's profile shows about them. A field left out of the
 * input stays as it is; an empty one is cleared. Members change their own;
 * officers who manage the roster change anyone's.
 */
export const updateProfile = defineAction({
  name: "members.updateProfile",
  input: z
    .object({
      memberId: z.uuid(),
      preferredFirstName: optionalText(
        50,
        "Keep the preferred first name to 50 characters or fewer.",
      ).optional(),
      pronouns: optionalText(40, PRONOUNS_TOO_LONG).optional(),
      phone: optionalText(
        30,
        "Keep the phone number to 30 characters or fewer.",
      )
        .refine((v) => v === null || readPhone(v) !== null, {
          message: PHONE_REFUSED,
        })
        .transform((v) => v && readPhone(v))
        .optional(),
      birthdayMonth: z.int().min(1).max(12).nullable().optional(),
      birthdayDay: z.int().min(1).max(31).nullable().optional(),
    })
    .refine((i) => (i.birthdayMonth == null) === (i.birthdayDay == null), {
      path: ["birthdayDay"],
      message: "Choose both the month and the day.",
    })
    .refine(
      (i) =>
        i.birthdayMonth == null ||
        i.birthdayDay == null ||
        // 2000 was a leap year, so February 29 counts.
        new Date(
          Date.UTC(2000, i.birthdayMonth - 1, i.birthdayDay),
        ).getUTCMonth() ===
          i.birthdayMonth - 1,
      {
        path: ["birthdayDay"],
        message: "That month doesn't have that day. Choose another day.",
      },
    ),
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const { memberId, ...fields } = input;
    const changes = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    // The same who-can-edit rules as saveProfileAnswers.
    const viewer = {
      memberId: actor.memberId,
      managesRoster: can(
        await loadAccess(tx, actor.memberId),
        "manage-the-roster",
      ),
    };
    const byKey = new Map((await listProfileFields(tx)).map((f) => [f.key, f]));
    const touched = [
      ["pronouns", "pronouns"],
      ["phone", "phone"],
      ["birthdayMonth", "birthday"],
      ["birthdayDay", "birthday"],
    ] as const;
    for (const [column, key] of touched) {
      const field = byKey.get(key);
      if (column in changes && field && !canEdit(field, memberId, viewer)) {
        throw new InvalidInput(column, "Only officers can change this.");
      }
    }
    const [was] = await tx
      .select({
        preferredFirstName: members.preferredFirstName,
        pronouns: members.pronouns,
        phone: members.phone,
        birthdayMonth: members.birthdayMonth,
        birthdayDay: members.birthdayDay,
      })
      .from(members)
      .where(notDeleted(memberId));
    const [member] = Object.keys(changes).length
      ? await tx
          .update(members)
          .set(changes)
          .where(notDeleted(memberId))
          .returning(memberNameColumns)
      : await tx
          .select(memberNameColumns)
          .from(members)
          .where(notDeleted(memberId));
    if (!member || !was) throw new NotFound("That member");
    const differs = (column: keyof typeof was) =>
      column in changes && (changes[column] ?? null) !== was[column];
    return {
      id: member.id,
      name: memberName(member),
      changes: [
        differs("preferredFirstName")
          ? {
              field: "Preferred first name",
              before: was.preferredFirstName,
              after: fields.preferredFirstName ?? null,
            }
          : null,
        // Contact and personal details are never kept, only that they changed.
        differs("phone") ? { field: "Phone", withheld: true as const } : null,
        differs("pronouns")
          ? { field: "Pronouns", withheld: true as const }
          : null,
        differs("birthdayMonth") || differs("birthdayDay")
          ? { field: "Birthday", withheld: true as const }
          : null,
      ],
    };
  },
  audit: (_input, member) =>
    fieldEntries(
      {
        summary: "Changed a member's profile",
        recordType: "member",
        recordId: member.id,
        recordName: member.name,
      },
      member.changes,
    ),
});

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
    // One an import or an update held stays held, until an officer sends it.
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

/**
 * Signs a member out everywhere and stops their old password working, then
 * queues the email with a link to set a new one, naming who reset it.
 */
async function forceReset(
  tx: Database,
  memberId: string,
  by: { byMemberId: string } | { bySystemAdmin: string },
) {
  const [member] = await tx
    .select({ ...memberNameColumns, accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member?.accountId) throw new NotFound("That member");
  if ((await resetOffer(tx, member.id)).blocked) {
    throw new InvalidInput(
      "memberId",
      `${shownFirstName(member)} hasn't set a password yet, so there's none to reset.`,
    );
  }
  // The account before its sessions, as every other change locks them. The
  // email can have changed while this waited for the account.
  const [account] = await tx
    .update(accounts)
    .set({ passwordResetForcedAt: now() })
    .where(eq(accounts.id, member.accountId))
    .returning({ email: accounts.email });
  if (!account) throw new NotFound("That member");
  const googleEnded = await endGoogleSignIn(tx, member.accountId);
  await endSessions(tx, member.accountId);
  await forgetWrongPasswords(tx, account.email);
  // Only the link in this reset's own email sets the new password.
  await forgetResetLinks(tx, member.accountId);
  await queueOfficerResetEmail(tx, {
    accountId: member.accountId,
    googleEnded,
    ...by,
  });
  return { id: member.id, name: memberName(member) };
}

// The member's name only, never the link.
const forcedResetAudit = (
  _input: unknown,
  member: { id: string; name: string },
) => ({
  summary: "Forced a member's password reset",
  recordType: "member",
  recordId: member.id,
  recordName: member.name,
  verb: "reset" as const,
  // The member's name only, never the link.
  change: { field: "Password", withheld: true as const },
});

/**
 * Signs a member out everywhere and stops their old password working, then
 * emails them a link to set a new one, through the outbox. Their old password
 * gets them the "Set a new password" page until they use the link.
 */
export const forcePasswordReset = defineAction({
  name: FORCE_RESET_ACTION,
  input: z.object({ memberId: z.uuid() }),
  permission: "force-a-password-reset",
  feature: "force-password-reset",
  lastAdminCheck: true,
  run: async ({ tx, actor, input }) => {
    await countOfficerWork(tx, "password-resets", actor.memberId);
    return forceReset(tx, input.memberId, { byMemberId: actor.memberId });
  },
  audit: forcedResetAudit,
});

/**
 * The system admin forcing an admin's password reset, from the Admins page:
 * the same reset and email, naming the system admin. It goes through for the
 * only admin too, since they can still set a new password from the email.
 */
export const forceAdminPasswordResetAsSystemAdmin = defineSystemAction({
  name: FORCE_RESET_ACTION,
  input: z.object({ memberId: z.uuid() }),
  run: async ({ tx, input, by }) => {
    const [admin] = await tx
      .select({ id: admins.memberId })
      .from(admins)
      .where(eq(admins.memberId, input.memberId));
    if (!by || !admin) throw new NotFound("That admin");
    return forceReset(tx, input.memberId, { bySystemAdmin: by });
  },
  audit: forcedResetAudit,
});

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

/**
 * A status can be deleted once only removed members have it, so someone coming
 * back can have none left: they get the one chosen in every term that hasn't
 * ended, from someone who may change a member's status. Refuses when theirs is
 * gone and none was chosen. Answers the new status's name, or null when theirs
 * is still there.
 */
async function replaceDeletedStatus(
  tx: Database,
  actor: Actor,
  memberId: string,
  accountTypeId: string | undefined,
): Promise<string | null> {
  const theirs = await tx
    .select({
      termId: memberAccountTypes.termId,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(memberAccountTypes)
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .where(
      and(
        eq(memberAccountTypes.memberId, memberId),
        inArray(memberAccountTypes.termId, await unendedTermIds(tx)),
      ),
    )
    .orderBy(asc(terms.startsOn));
  if (!theirs.length) return null;
  // Held until this commits, so none of them can be deleted meanwhile. Only
  // their keys, so changing what a status builds on doesn't wait for this.
  const types = await tx
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      deletedAt: accountTypes.deletedAt,
    })
    .from(accountTypes)
    .where(
      inArray(accountTypes.id, [
        ...theirs.map((t) => t.accountTypeId),
        ...(accountTypeId ? [accountTypeId] : []),
      ]),
    )
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name))
    .for("key share");
  const typeOf = (id: string | undefined) => types.find((t) => t.id === id);
  const gone = theirs.filter((t) => typeOf(t.accountTypeId)?.deletedAt);
  if (!gone.length) return null;
  if (!can(await loadAccess(tx, actor.memberId), "change-a-members-status")) {
    throw new InvalidInput(
      "",
      `Their status, ${typeOf(gone[0].accountTypeId)!.name}, was deleted, and you can't give them another. Ask an admin to restore them.`,
    );
  }
  const chosen = typeOf(accountTypeId);
  if (!chosen || chosen.deletedAt) {
    throw new InvalidInput("accountTypeId", "Choose a status.");
  }
  for (const { termId } of gone) {
    await recordStatuses(tx, termId, [{ memberId, accountTypeId: chosen.id }]);
  }
  await followAccountTypes(tx, [memberId]);
  return chosen.name;
}

/**
 * Restores a removed member: they can sign in again. The positions and
 * sign-ups removing them ended stay ended.
 */
export const restoreMember = defineAction({
  name: "members.restore",
  input: z.object({
    memberId: z.uuid(),
    /** Their status from now on, when the one they had was deleted. */
    accountTypeId: z.uuid().optional(),
  }),
  permission: "remove-members",
  feature: "remove-members",
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select({
        ...memberNameColumns,
        removedAt: members.removedAt,
        deletedAt: members.deletedAt,
      })
      .from(members)
      .where(eq(members.id, input.memberId))
      // Two people restoring them at once: the second finds it done.
      .for("update");
    if (!member) throw new NotFound("That member");
    // A deleted account has nothing left to sign in with.
    if (member.deletedAt) throw new Forbidden();
    let newStatus: string | null = null;
    if (member.removedAt) {
      await tx
        .update(members)
        .set({ removedAt: null, removedByMemberId: null })
        .where(eq(members.id, member.id));
      // A term that started without them gives them the last status they had.
      const missed = await statusesNotCarried(tx, { memberId: member.id });
      if (missed.length) {
        await tx.insert(memberAccountTypes).values(missed);
        await followAccountTypes(tx, [member.id]);
      }
      newStatus = await replaceDeletedStatus(
        tx,
        actor,
        member.id,
        input.accountTypeId,
      );
      await queueResend(tx, [member.id]);
    }
    return {
      id: member.id,
      name: memberName(member),
      changed: member.removedAt !== null,
      newStatus,
    };
  },
  audit: (_input, member) => {
    if (!member.changed) return null;
    const entry = (summary: string) => ({
      summary,
      recordType: "member",
      recordId: member.id,
      recordName: member.name,
    });
    return [
      entry("Restored a removed member"),
      ...(member.newStatus
        ? [entry(`Changed a member's status to ${member.newStatus}`)]
        : []),
    ];
  },
});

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

/**
 * One answer as sent. `checkAnswer` limits its length by the field's kind, so
 * the message lands on that field: a limit here would name only the whole list.
 */
export const answerText = z
  .string()
  .trim()
  .nullable()
  .transform((v) => v || null);

/** What an answer to each kind of field may be; a message for the form when it isn't. */
export function checkAnswer(field: ProfileField, value: string): string | null {
  switch (field.key) {
    case "pronouns":
      return value.length > 40 ? PRONOUNS_TOO_LONG : null;
    case "phone":
      return value.length > 30 || readPhone(value) === null
        ? PHONE_REFUSED
        : null;
    case "birthday": {
      const [, m, d] = /^(\d{2})-(\d{2})$/.exec(value) ?? [];
      if (!m || !d) return "Choose both the month and the day.";
      // 2000 was a leap year, so February 29 counts.
      return new Date(Date.UTC(2000, Number(m) - 1, Number(d))).getUTCDate() ===
        Number(d)
        ? null
        : "That month doesn't have that day. Choose another day.";
    }
    case "birth-year": {
      const year = Number(value);
      return /^\d{4}$/.test(value) &&
        year >= 1900 &&
        year <= now().getUTCFullYear()
        ? null
        : "Enter the year, like 2004.";
    }
  }
  switch (field.kind) {
    case "choice":
      return field.options.includes(value)
        ? null
        : "Choose one of the options.";
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
        ? null
        : "Enter a date.";
    case "paragraph":
      return value.length > 2000
        ? `Keep the ${field.name.toLowerCase()} to 2,000 characters or fewer.`
        : null;
    case "short-text":
      return value.length > 200
        ? `Keep the ${field.name.toLowerCase()} to 200 characters or fewer.`
        : null;
  }
}

/** The member's choice on Edit profile, as stored. */
const CHOICE_STORED = {
  everyone: "everyone",
  some: "some",
  officers: "officers",
  "only-me": "private",
} as const;

/**
 * Saves a member's names, their answers to their profile fields and, for
 * fields each member decides, who sees their answer. Members change their own
 * names, and the fields of theirs they may edit; officers who manage the
 * roster change anyone's, except what only an import fills. The sign-in email
 * changes on its own page. Any refused field refuses the whole save.
 */
export const saveProfileAnswers = defineAction({
  name: "members.saveProfileAnswers",
  input: z.object({
    memberId: z.uuid(),
    firstName: correctedName("first name").optional(),
    middleName: optionalText(
      50,
      "Keep the middle name to 50 characters or fewer.",
    ).optional(),
    lastName: correctedName("last name").optional(),
    preferredFirstName: optionalText(
      50,
      "Keep the preferred first name to 50 characters or fewer.",
    ).optional(),
    answers: z.record(z.uuid(), answerText).optional(),
    visibility: z
      .record(z.uuid(), z.enum(["everyone", "some", "officers", "only-me"]))
      .optional(),
  }),
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select({
        ...memberNameColumns,
        middleName: members.middleName,
        phone: members.phone,
        birthdayMonth: members.birthdayMonth,
        birthdayDay: members.birthdayDay,
      })
      .from(members)
      .where(notDeleted(input.memberId))
      .for("update");
    if (!member) throw new NotFound("That member");
    const viewer = {
      memberId: actor.memberId,
      managesRoster: can(
        await loadAccess(tx, actor.memberId),
        "manage-the-roster",
      ),
    };
    const fields = new Map((await listProfileFields(tx)).map((f) => [f.id, f]));
    const field = (id: string) => {
      const f = fields.get(id);
      // Deleted since the form was opened, so it says so on that field.
      if (!f) throw new InvalidInput(id, "This field was removed.");
      return f;
    };

    const onMember: Partial<
      Pick<
        typeof members.$inferInsert,
        | "firstName"
        | "middleName"
        | "lastName"
        | "preferredFirstName"
        | "pronouns"
        | "phone"
        | "birthdayMonth"
        | "birthdayDay"
      >
    > = {};
    // The member corrects their own names, and roster managers anyone's: who
    // may call this at all.
    const { firstName, middleName, lastName } = input;
    if (firstName !== undefined && firstName !== member.firstName) {
      onMember.firstName = firstName;
    }
    if (middleName !== undefined && middleName !== member.middleName) {
      onMember.middleName = middleName;
    }
    if (lastName !== undefined && lastName !== member.lastName) {
      onMember.lastName = lastName;
    }
    const renamed = Object.keys(onMember).length > 0;
    if (input.preferredFirstName !== undefined) {
      onMember.preferredFirstName = input.preferredFirstName;
    }
    const answers: { fieldId: string; value: string | null }[] = [];
    for (const [id, value] of Object.entries(input.answers ?? {})) {
      const f = field(id);
      if (f.key === "name" || f.key === "email") {
        throw new InvalidInput(id, "This can't be changed here.");
      }
      if (!canEdit(f, input.memberId, viewer)) {
        throw new InvalidInput(id, "Only officers can change this.");
      }
      const problem = value === null ? null : checkAnswer(f, value);
      if (problem) throw new InvalidInput(id, problem);
      if (f.key === "pronouns") onMember.pronouns = value;
      else if (f.key === "phone") onMember.phone = formatPhone(value);
      else if (f.key === "birthday") {
        onMember.birthdayMonth = value ? Number(value.slice(0, 2)) : null;
        onMember.birthdayDay = value ? Number(value.slice(3)) : null;
      } else answers.push({ fieldId: id, value });
    }

    const answered = new Map(
      (
        await tx
          .select({
            fieldId: profileAnswers.fieldId,
            value: profileAnswers.value,
          })
          .from(profileAnswers)
          .where(eq(profileAnswers.memberId, member.id))
      ).map((a) => [a.fieldId, a.value]),
    );
    const changes = changedDetails(member, onMember, input.preferredFirstName);
    for (const a of answers) {
      if ((answered.get(a.fieldId) ?? null) !== a.value) {
        // A profile field's answer may be anything about them, so it's never kept.
        changes.push({ field: field(a.fieldId).name, withheld: true });
      }
    }

    const choices: { fieldId: string; visibility: string }[] = [];
    for (const [id, choice] of Object.entries(input.visibility ?? {})) {
      const f = field(id);
      if (f.whoDecides !== "member") {
        throw new InvalidInput(
          id,
          "Who sees this is now set by the chapter. Reload the page.",
        );
      }
      if (choice === "some" && f.visibility !== "some") {
        throw new InvalidInput(id, "Choose who can see it.");
      }
      choices.push({ fieldId: id, visibility: CHOICE_STORED[choice] });
    }

    if (Object.keys(onMember).length) {
      await tx.update(members).set(onMember).where(eq(members.id, member.id));
    }
    for (const a of answers) {
      await tx
        .insert(profileAnswers)
        .values({ memberId: member.id, ...a })
        .onConflictDoUpdate({
          target: [profileAnswers.memberId, profileAnswers.fieldId],
          set: { value: a.value },
        });
    }
    for (const c of choices) {
      await tx
        .insert(profileAnswers)
        .values({ memberId: member.id, ...c })
        .onConflictDoUpdate({
          target: [profileAnswers.memberId, profileAnswers.fieldId],
          set: { visibility: c.visibility },
        });
    }
    const [named] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, member.id));
    if (memberName(named!) !== memberName(member)) {
      await followNewName(tx, member.id);
    }
    return { id: member.id, name: memberName(named!), renamed, changes };
  },
  audit: (_input, member) =>
    fieldEntries(
      {
        summary: member.renamed
          ? "Changed a member's name"
          : "Changed a member's profile",
        recordType: "member",
        recordId: member.id,
        recordName: member.name,
      },
      member.changes,
    ),
});

/**
 * What a profile save changed, as the log keeps it: names with their values,
 * and contact and personal details only as having changed.
 */
function changedDetails(
  was: {
    firstName: string;
    middleName: string | null;
    lastName: string;
    preferredFirstName: string | null;
    pronouns: string | null;
    phone: string | null;
    birthdayMonth: number | null;
    birthdayDay: number | null;
  },
  now: Partial<typeof members.$inferInsert>,
  preferredFirstName: string | null | undefined,
): AuditChange[] {
  const changes: AuditChange[] = [];
  const named = [
    ["firstName", "First name"],
    ["middleName", "Middle name"],
    ["lastName", "Last name"],
  ] as const;
  for (const [column, field] of named) {
    if (now[column] !== undefined && now[column] !== was[column]) {
      changes.push({ field, before: was[column], after: now[column] ?? null });
    }
  }
  if (
    preferredFirstName !== undefined &&
    (preferredFirstName ?? null) !== was.preferredFirstName
  ) {
    changes.push({
      field: "Preferred first name",
      before: was.preferredFirstName,
      after: preferredFirstName,
    });
  }
  const withheld = [
    ["phone", "Phone"],
    ["pronouns", "Pronouns"],
  ] as const;
  for (const [column, field] of withheld) {
    if (now[column] !== undefined && (now[column] ?? null) !== was[column]) {
      changes.push({ field, withheld: true });
    }
  }
  if (
    (now.birthdayMonth !== undefined &&
      now.birthdayMonth !== was.birthdayMonth) ||
    (now.birthdayDay !== undefined && now.birthdayDay !== was.birthdayDay)
  ) {
    changes.push({ field: "Birthday", withheld: true });
  }
  return changes;
}

/** Deletes a member's current photo files, through their records. */
async function removePhotoFiles(
  tx: Database,
  memberId: string,
  by: string,
  reason: string,
  except: string[] = [],
) {
  const current = [
    ...(await loadPhotoFiles(tx, [memberId], "large")),
    ...(await loadPhotoFiles(tx, [memberId], "small")),
  ].filter((f) => !except.includes(f.id));
  for (const file of current) {
    await removeStoredFileAfterCommit(tx, file, by, reason);
  }
}

const photoInput = z.object({
  memberId: z.uuid(),
  largeFileId: z.uuid(),
  smallFileId: z.uuid(),
});

/**
 * Makes a member's photo the two uploads the browser just made (the 512 and
 * 128 pixel copies of the crop) and deletes the photo they replace. Members
 * change their own; officers who manage the roster change anyone's.
 */
export const setMemberPhoto = defineAction({
  name: "members.setPhoto",
  input: photoInput,
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(notDeleted(input.memberId))
      .for("update");
    if (!member) throw new NotFound("That member");
    const copies = [
      [input.largeFileId, "large"],
      [input.smallFileId, "small"],
    ] as const;
    for (const [fileId, size] of copies) {
      const [file] = await tx
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.id, fileId), isNull(storedFiles.deletedAt)));
      if (
        !file ||
        file.uploadedBy !== actor.memberId ||
        file.kind !== "profile-photo" ||
        file.contentType !== "image/jpeg" ||
        file.belongsToType !== photoOwner(size) ||
        file.belongsToId !== input.memberId
      ) {
        throw new InvalidInput(
          "fileId",
          "Couldn't save your photo. Try again.",
        );
      }
      const confirmed = await confirmUpload(tx, actor, { fileId });
      if (!confirmed.ok) {
        throw new InvalidInput(
          "fileId",
          "Couldn't save your photo. Try again.",
        );
      }
    }
    await removePhotoFiles(
      tx,
      input.memberId,
      actor.memberId,
      "Replaced by a new photo",
      [input.largeFileId, input.smallFileId],
    );
    return { id: member.id, name: memberName(member) };
  },
  audit: (_input, member) => ({
    summary: "Changed a member's photo",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/** Deletes a member's photo, so their initials show. Same people as setMemberPhoto. */
export const removeMemberPhoto = defineAction({
  name: "members.removePhoto",
  input: z.object({ memberId: z.uuid() }),
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, input.memberId))
      .for("update");
    if (!member) throw new NotFound("That member");
    await removePhotoFiles(tx, input.memberId, actor.memberId, "Photo removed");
    return { id: member.id, name: memberName(member) };
  },
  audit: (_input, member) => ({
    summary: "Removed a member's photo",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});
