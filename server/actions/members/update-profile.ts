import { fieldEntries } from "../../audit-changes.ts";
import { and } from "drizzle-orm";
import { z } from "zod";
import { PHONE_REFUSED, readPhone } from "../../../lib/phone.ts";
import { members } from "../../db/schema.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { canEdit, listProfileFields } from "../../profile-fields.ts";
import { defineAction, InvalidInput, NotFound } from "../define.ts";
import { optionalText, PRONOUNS_TOO_LONG, notDeleted } from "./member-input.ts";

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
