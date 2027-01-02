import { fieldEntries } from "../../audit-changes.ts";
import type { AuditChange } from "../../audit-record.ts";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { formatPhone, PHONE_REFUSED, readPhone } from "../../../lib/phone.ts";
import { now } from "../../clock.ts";
import { members, profileAnswers } from "../../db/schema.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import {
  canEdit,
  listProfileFields,
  type ProfileField,
} from "../../profile-fields.ts";
import { defineAction, InvalidInput, NotFound } from "../define.ts";
import { optionalText, PRONOUNS_TOO_LONG, notDeleted } from "./member-input.ts";
import { followNewName } from "./follow-new-name.ts";

/** A corrected name: "Enter a first name." reads right to its owner too. */
const correctedName = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter a ${what}.`)
    .max(50, `Keep the ${what} to 50 characters or fewer.`);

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
