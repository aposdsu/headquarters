import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { sentBefore } from "../../first-try.ts";
import type { Database } from "../../db/index.ts";
import { accountTypes, memberAccountTypes, members } from "../../db/schema.ts";
import { followAccountTypes } from "../../dues-tasks.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";
import { carryStatusChanges } from "../../term-start.ts";
import { termForToday } from "../../terms.ts";
import { defineAction, InvalidInput, NotFound } from "../define.ts";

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
