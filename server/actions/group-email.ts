import { eq } from "drizzle-orm";
import { z } from "zod";
import { sanitizeRichText } from "../../lib/rich-text.ts";
import { groupEmailAudiences, groupEmails } from "../db/schema.ts";
import { GROUP_EMAIL_KIND } from "../email/group-email.ts";
import {
  coveredMembers,
  groupAudience,
  groupEmailKey,
} from "../group-email.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { listSavedFilters } from "../members/saved-filters.ts";
import { loadAccess } from "../permissions/check.ts";
import { defineAction, NotFound } from "./define.ts";

/** The message's words, without its markup. */
const wordsOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;| /g, " ")
    .trim();

/** The first word in braces HQ doesn't fill in, such as "{name}". */
export function unknownBraces(html: string): string | null {
  for (const m of wordsOf(html).matchAll(/\{[^{}]*\}/g)) {
    if (m[0] !== "{first name}") return m[0];
  }
  return null;
}

const input = z
  .object({
    // The form's key, so pressing Send twice sends once.
    id: z.uuid(),
    subject: z.string().trim().max(200),
    body: z.string().max(200_000),
    audience: groupAudience
      .omit({ savedFilterId: true })
      .default({ accountTypeIds: [], groupIds: [], positionIds: [] }),
    savedFilterId: z.uuid().nullish(),
  })
  .superRefine((v, ctx) => {
    const a = v.audience;
    if (
      !v.savedFilterId &&
      !a.accountTypeIds.length &&
      !a.groupIds.length &&
      !a.positionIds.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["audience"],
        message: "Choose who gets this email.",
      });
    }
    if (!v.subject) {
      ctx.addIssue({
        code: "custom",
        path: ["subject"],
        message: "Add a subject.",
      });
    }
    const unknown = unknownBraces(v.body);
    if (!wordsOf(v.body)) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: "Write a message.",
      });
    } else if (unknown) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `HQ only fills in {first name}. Change or remove ${unknown}.`,
      });
    }
  });

// Results of a Send pressed again for an email already sent: nothing new to
// record in the audit log.
const repeats = new WeakSet<object>();

/**
 * Sends an email to everyone the audience covers now, each their own copy.
 * Members whose email bounces are left out and counted; the rest go in one
 * outbox job, fixed now, so a saved filter is counted when it's sent.
 */
export const sendGroupEmail = defineAction({
  name: "group-email.send",
  input,
  permission: "email-a-group",
  feature: "group-email",
  run: async ({ tx, actor, input }) => {
    const result = { id: input.id };
    const [already] = await tx
      .select({ id: groupEmails.id })
      .from(groupEmails)
      .where(eq(groupEmails.id, input.id));
    if (already) {
      repeats.add(result);
      return result;
    }
    const access = await loadAccess(tx, actor.memberId);
    if (
      input.savedFilterId &&
      !(await listSavedFilters(tx, access)).some(
        (f) => f.id === input.savedFilterId,
      )
    ) {
      throw new NotFound("That saved filter");
    }
    const covered = await coveredMembers(tx, access, {
      ...input.audience,
      savedFilterId: input.savedFilterId,
    });
    const to = covered.filter((m) => !m.bounced);
    await tx.insert(groupEmails).values({
      id: input.id,
      sentByMemberId: actor.memberId,
      subject: input.subject,
      body: sanitizeRichText(input.body),
      savedFilterId: input.savedFilterId ?? null,
      recipientCount: to.length,
      skippedBounced: covered.length - to.length,
    });
    const rows = [
      ...input.audience.accountTypeIds.map((id) => ({ accountTypeId: id })),
      ...input.audience.groupIds.map((id) => ({ groupId: id })),
      ...input.audience.positionIds.map((id) => ({ positionId: id })),
    ];
    if (rows.length) {
      await tx
        .insert(groupEmailAudiences)
        .values(rows.map((r) => ({ groupEmailId: input.id, ...r })));
    }
    await queueSideEffect(tx, {
      key: groupEmailKey(input.id),
      kind: GROUP_EMAIL_KIND,
      payload: { id: input.id, memberIds: to.map((m) => m.id) },
    });
    return result;
  },
  audit: (input, result) =>
    repeats.has(result)
      ? null
      : {
          summary: "Sent a group email",
          recordType: "group-email",
          recordId: input.id,
          recordName: input.subject,
        },
});
