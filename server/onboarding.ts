import { formatPhone } from "../lib/phone.ts";
import { eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accounts, members, profileAnswers } from "./db/schema.ts";
import { forcedSwitch, switchState } from "./features/check.ts";
import {
  ALWAYS_ASKED,
  audienceNames,
  birthdayValue,
  listOnboardingFields,
  listProfileFields,
  whoCanSee,
  type ProfileField,
} from "./profile-fields.ts";
import { allIn } from "./in-turn.ts";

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
 * Whether the chapter's own step makes a new member fill this field in: it's
 * marked for onboarding and the member may fill it in. Name, phone and email
 * have steps of their own, and pronouns stay optional.
 */
export const filledInOnboarding = (f: ProfileField) =>
  f.askDuringOnboarding &&
  !ALWAYS_ASKED.includes(f.key ?? "") &&
  f.key !== "pronouns" &&
  f.whoEdits === "member-and-officers" &&
  // A choice with nothing to choose can't be required of anyone.
  (f.kind !== "choice" || f.options.length > 0);

/** The fields the chapter's own step asks for, each one required. */
export async function detailFields(db: Database): Promise<ProfileField[]> {
  return (await listOnboardingFields(db)).filter(filledInOnboarding);
}

/**
 * Who sees a member's phone and email, as the contact step says under each;
 * null for one every member sees.
 */
export async function contactSeenBy(db: Database) {
  const fields = (await listProfileFields(db)).map((f) => ({
    ...f,
    shownTo: f.visibility,
  }));
  const names = await audienceNames(db, fields);
  const seenBy = (key: string) => {
    const field = fields.find((f) => f.key === key);
    return field ? whoCanSee(field.shownTo, names[field.id]) : null;
  };
  return { phone: seenBy("phone"), email: seenBy("email") };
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
    /** The address they sign in with. */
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
  const [row] = await db
    .select({ member: members, email: accounts.email })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  if (!row) return null;
  const { member, email } = row;
  if (!member.onboardingStep) return null;
  const [fields, answers] = await allIn(db, [
    async () => detailFields(db),
    async () =>
      db
        .select({
          fieldId: profileAnswers.fieldId,
          value: profileAnswers.value,
        })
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
      phone: formatPhone(member.phone ?? ""),
      email,
    },
    fields: fields.map((f) => ({
      ...f,
      value: (f.key === "birthday" ? birthday : answered.get(f.id)) ?? "",
    })),
  };
}
