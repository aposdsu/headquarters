import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../auth.ts";
import { missingAnswer } from "../../lib/missing-answer.ts";
import { TOO_LONG } from "../../lib/new-password.ts";
import { createAccount } from "../accounts.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  admins,
  invitations,
  members,
  profileAnswers,
} from "../db/schema.ts";
import { readInvitationLink } from "../invitations.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { membersChanged } from "../messages/access.ts";
import { followChapterChats } from "../messages/chapter-chats.ts";
import { detailFields, invitationsOpen } from "../onboarding.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";
import { answerText, checkAnswer, optionalText } from "./members.ts";
import { tellAdminMade } from "../notifications/admin-made.ts";
import { PHONE_REFUSED, readPhone } from "../../lib/phone.ts";

// Accepting an invitation and onboarding. These are the new member's own
// actions, so they need no permission, and they're behind the invitations
// switch by whether it's off, not by who it reaches.

/**
 * Makes the account for an invitation's link, with the chosen password, and
 * links it to the member, who is the actor.
 */
export const acceptInvitation = defineAction({
  name: "members.accept-invitation",
  input: z.object({
    token: z.string().min(1).max(100),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, "Use at least 8 characters.")
      .max(MAX_PASSWORD_LENGTH, TOO_LONG),
  }),
  // Joining can make them an admin, which a system admin decided when they
  // invited them; the invited person can't change permissions, so the check
  // would refuse every admin invitation.
  permissionGiversCheck: false,
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    if (!(await invitationsOpen(tx))) throw new NotFound("That invitation");
    // One acceptance at a time: a second one waits here, then finds the
    // invitation used.
    const [member] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, actor.memberId))
      .for("update");
    const link = await readInvitationLink(tx, input.token);
    if (!member || link.state !== "open" || link.memberId !== actor.memberId) {
      throw new NotFound("That invitation");
    }
    const [taken] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(sql`lower(${accounts.email}) = lower(${link.email})`);
    if (taken) {
      throw new InvalidInput(
        "password",
        "This email already has an account. Sign in instead.",
      );
    }
    const account = await createAccount(tx, {
      email: link.email,
      password: input.password,
      name: memberName(member),
    });
    await tx
      .update(members)
      .set({ accountId: account.id, onboardingStep: 1 })
      .where(eq(members.id, member.id));
    await membersChanged(tx, [member.id]);
    // The chapter's chats take only people with an account.
    await followChapterChats(tx);
    const [accepted] = await tx
      .update(invitations)
      .set({ acceptedAt: now() })
      .where(eq(invitations.memberId, member.id))
      .returning({ adminBy: invitations.adminBySystemAdmin });
    // A system admin invited them to be an admin: joining makes them one.
    if (accepted && accepted.adminBy !== null) {
      const made = await tx
        .insert(admins)
        .values({
          memberId: member.id,
          addedBySystemAdmin: accepted.adminBy || null,
        })
        .onConflictDoNothing()
        .returning({ memberId: admins.memberId });
      if (made.length > 0) {
        await tellAdminMade(tx, member.id, {
          systemAdmin: accepted.adminBy || null,
        });
      }
    }
    return { id: member.id, name: memberName(member), email: link.email };
  },
  audit: (_input, member) => ({
    summary: "Accepted their invitation",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/**
 * The step a member being onboarded has reached, locking their record. Refuses
 * a save for a step they haven't got to, or once they've finished.
 */
async function reachedStep(tx: Database, memberId: string, step: number) {
  if (!(await invitationsOpen(tx))) throw new NotFound("That step");
  const [member] = await tx
    .select({ reached: members.onboardingStep })
    .from(members)
    .where(eq(members.id, memberId))
    .for("update");
  if (!member?.reached || member.reached < step) {
    throw new NotFound("That step");
  }
  return member.reached;
}

/** Records that `step` is saved: on to the next, or finished after the last. */
async function advance(
  tx: Database,
  memberId: string,
  step: number,
  reached: number,
  steps: number,
) {
  const next = step < steps ? Math.max(reached, step + 1) : null;
  const [member] = await tx
    .update(members)
    .set({ onboardingStep: next })
    .where(eq(members.id, memberId))
    .returning(memberNameColumns);
  return { id: memberId, name: memberName(member!), next };
}

const audit = (
  _input: unknown,
  member: { id: string; name: string; next: number | null },
) => ({
  summary: member.next ? "Saved a step of onboarding" : "Finished onboarding",
  recordType: "member",
  recordId: member.id,
  recordName: member.name,
});

const requiredName = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter your ${what}.`)
    .max(50, `Keep your ${what} to 50 characters or fewer.`);

/** Step 1: their names and pronouns. Only the first and last name are required. */
export const saveAboutYou = defineAction({
  name: "members.onboard-about",
  input: z.object({
    firstName: requiredName("first name"),
    middleName: optionalText(
      50,
      "Keep your middle name to 50 characters or fewer.",
    ),
    lastName: requiredName("last name"),
    preferredFirstName: optionalText(
      50,
      "Keep your preferred first name to 50 characters or fewer.",
    ),
    pronouns: optionalText(40, "Keep your pronouns to 40 characters or fewer."),
  }),
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const reached = await reachedStep(tx, actor.memberId, 1);
    await tx.update(members).set(input).where(eq(members.id, actor.memberId));
    const steps = (await detailFields(tx)).length ? 3 : 2;
    return advance(tx, actor.memberId, 1, reached, steps);
  },
  audit,
});

/**
 * Step 2: the phone number, required. Their email isn't asked for: it's also
 * what they sign in with, so it changes only in Settings, once a link sent to
 * the new address is opened.
 */
export const saveContact = defineAction({
  name: "members.onboard-contact",
  input: z.object({
    phone: z
      .string()
      .trim()
      .min(1, "Enter your phone number.")
      .max(30, "Keep your phone number to 30 characters or fewer.")
      .refine((v) => readPhone(v) !== null, PHONE_REFUSED)
      .transform((v) => readPhone(v)!),
  }),
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const reached = await reachedStep(tx, actor.memberId, 2);
    await tx.update(members).set(input).where(eq(members.id, actor.memberId));
    const steps = (await detailFields(tx)).length ? 3 : 2;
    return advance(tx, actor.memberId, 2, reached, steps);
  },
  audit,
});

/** Step 3: every field the chapter requires. Finishes onboarding. */
export const saveDetails = defineAction({
  name: "members.onboard-details",
  input: z.object({ answers: z.record(z.uuid(), answerText) }),
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const fields = await detailFields(tx);
    // With the last required field gone, there's no third step: someone at
    // step 2 or 3 is finished.
    const steps = fields.length ? 3 : 2;
    const reached = await reachedStep(tx, actor.memberId, steps);
    for (const field of fields) {
      const value = input.answers[field.id];
      if (!value) {
        throw new InvalidInput(field.id, missingAnswer(field));
      }
      const problem = checkAnswer(field, value);
      if (problem) throw new InvalidInput(field.id, problem);
      if (field.key === "birthday") {
        await tx
          .update(members)
          .set({
            birthdayMonth: Number(value.slice(0, 2)),
            birthdayDay: Number(value.slice(3)),
          })
          .where(eq(members.id, actor.memberId));
      } else {
        await tx
          .insert(profileAnswers)
          .values({ memberId: actor.memberId, fieldId: field.id, value })
          .onConflictDoUpdate({
            target: [profileAnswers.memberId, profileAnswers.fieldId],
            set: { value },
          });
      }
    }
    return advance(tx, actor.memberId, steps, reached, steps);
  },
  audit,
});
