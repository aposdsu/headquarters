import { eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { members, profileAnswers } from "./db/schema.ts";
import { forcedSwitch, switchState } from "./features/check.ts";
import {
  ALWAYS_ASKED,
  birthdayValue,
  listOnboardingFields,
  type ProfileField,
} from "./profile-fields.ts";

// What a new member fills in before they reach HQ, in steps: about them,
// their contact details, then the fields the chapter requires, if any.

/** Each step's address under /welcome, in order. */
export const STEPS = ["about", "contact", "details"] as const;
export type Step = (typeof STEPS)[number];

/** The address of step 1, 2 or 3. */
export const stepPath = (step: number) => `/welcome/${STEPS[step - 1]}`;

/**
 * Whether invitations can be accepted and onboarding runs: unless the switch
 * is off. A switch on for some people still counts, since the invited person
 * isn't one of them yet and only someone it reaches could have invited them.
 */
export async function invitationsOpen(db: Database): Promise<boolean> {
  return (
    forcedSwitch("invitations") ??
    (await switchState(db, "invitations")) !== "off"
  );
}

/**
 * The fields the chapter's own step asks for, each one required: those marked
 * for onboarding that the member may fill in. Name, phone and email have
 * steps of their own, and pronouns stay optional.
 */
export async function detailFields(db: Database): Promise<ProfileField[]> {
  return (await listOnboardingFields(db)).filter(
    (f) =>
      !ALWAYS_ASKED.includes(f.key ?? "") &&
      f.key !== "pronouns" &&
      f.whoEdits === "member-and-officers" &&
      // A choice with nothing to choose can't be required of anyone.
      (f.kind !== "choice" || f.options.length > 0),
  );
}

export type Onboarding = {
  /** The furthest step they've reached, counting from 1. */
  reached: number;
  steps: number;
  member: {
    firstName: string;
    middleName: string;
    lastName: string;
    preferredFirstName: string;
    pronouns: string;
    phone: string;
    email: string;
  };
  /** The chapter's step: each field with what's saved, "" when nothing is. */
  fields: (ProfileField & { value: string })[];
};

/** What onboarding shows this member, or null when they aren't being onboarded. */
export async function loadOnboarding(
  db: Database,
  memberId: string,
): Promise<Onboarding | null> {
  const [member] = await db
    .select()
    .from(members)
    .where(eq(members.id, memberId));
  if (!member?.onboardingStep) return null;
  const [fields, answers] = await Promise.all([
    detailFields(db),
    db
      .select({ fieldId: profileAnswers.fieldId, value: profileAnswers.value })
      .from(profileAnswers)
      .where(eq(profileAnswers.memberId, memberId)),
  ]);
  const answered = new Map(answers.map((a) => [a.fieldId, a.value]));
  const birthday =
    member.birthdayMonth && member.birthdayDay
      ? birthdayValue(member.birthdayMonth, member.birthdayDay)
      : null;
  const steps = fields.length ? 3 : 2;
  return {
    // The chapter may have dropped its last required field since.
    reached: Math.min(member.onboardingStep, steps),
    steps,
    member: {
      firstName: member.firstName,
      middleName: member.middleName ?? "",
      lastName: member.lastName,
      preferredFirstName: member.preferredFirstName ?? "",
      pronouns: member.pronouns ?? "",
      phone: member.phone ?? "",
      email: member.email ?? "",
    },
    fields: fields.map((f) => ({
      ...f,
      value: (f.key === "birthday" ? birthday : answered.get(f.id)) ?? "",
    })),
  };
}
