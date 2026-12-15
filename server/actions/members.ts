import { randomUUID } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { accountTypes, memberAccountTypes, members } from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { termForToday } from "../terms.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// Members' records. Adding a member by hand needs
// "Manage the roster"; a member edits their own profile without it.
// Placeholder copy throughout, not yet worded by the designer.

/** Text a member may leave empty: "" and null both clear it. */
const optionalText = (max: number, tooLong: string) =>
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
      "Set up this term before adding members.",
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
          .max(254)
          .pipe(z.email("Enter an email address, like name@example.com.")),
      ])
      .nullable()
      .optional()
      .transform((v) => v || null),
    accountTypeId: z.uuid("Choose their status."),
  }),
  permission: "manage-the-roster",
  feature: "roster",
  run: async ({ tx, input }) => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, id));
    if (existing) {
      // A retry of a save that already went through. An id that belongs to
      // someone else isn't a retry.
      if (
        existing.firstName !== input.firstName ||
        existing.lastName !== input.lastName
      ) {
        throw new InvalidInput("id", "That id belongs to another member.");
      }
      return { id, name: memberName(existing), added: false };
    }

    if (input.email) {
      const [taken] = await tx
        .select({ id: members.id })
        .from(members)
        .where(sql`lower(${members.email}) = lower(${input.email})`);
      if (taken) {
        throw new InvalidInput("email", "A member already has this email.");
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
        .refine((v) => v === null || /^[0-9+().\-\s]+$/.test(v), {
          message: "Enter a phone number, like (619) 555-0134.",
        })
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
      { path: ["birthdayDay"], message: "That month doesn't have that day." },
    ),
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, input }) => {
    const { memberId, ...fields } = input;
    const changes = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    const [member] = Object.keys(changes).length
      ? await tx
          .update(members)
          .set(changes)
          .where(eq(members.id, memberId))
          .returning(memberNameColumns)
      : await tx
          .select(memberNameColumns)
          .from(members)
          .where(eq(members.id, memberId));
    if (!member) throw new NotFound("That member");
    return { id: member.id, name: memberName(member) };
  },
  audit: (_input, member) => ({
    summary: "Changed a member's profile",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/**
 * Saves a member's corrected email and clears its bouncing mark, so email to
 * it resumes. Saving the same address again clears the mark too.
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
    // Placeholder copy, not yet worded by the designer.
    if (taken) {
      throw new InvalidInput("email", "Another member already has this email.");
    }
    const [member] = await tx
      .update(members)
      .set({ email: input.email, emailBouncedAt: null })
      .where(eq(members.id, input.memberId))
      .returning(memberNameColumns);
    if (!member) throw new NotFound("That member");
    return { id: member.id, name: memberName(member) };
  },
  // The member's name only, never the address.
  audit: (_input, member) => ({
    summary: "Changed a member's email",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});
