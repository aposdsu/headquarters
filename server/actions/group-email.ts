import { eq } from "drizzle-orm";
import { z } from "zod";
import { messageProblem, NOBODY } from "../../lib/group-email.ts";
import { sanitizeRichText } from "../../lib/rich-text.ts";
import type { Database } from "../db/index.ts";
import {
  groupEmailAudiences,
  groupEmails,
  groupEmailSkipped,
} from "../db/schema.ts";
import { queueInBatches } from "../email/batches.ts";
import { GROUP_EMAIL_KIND } from "../email/group-email.ts";
import {
  coveredMembers,
  groupAudience,
  groupEmailKey,
  whoGetsIt,
  type SkipReason,
} from "../group-email.ts";
import { listSavedFilters } from "../members/saved-filters.ts";
import { loadAccess } from "../permissions/check.ts";
import { defineAction, InvalidInput, NotFound, type Actor } from "./define.ts";

const fields = z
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
    const problem = messageProblem(v.body);
    if (problem) {
      ctx.addIssue({ code: "custom", path: ["body"], message: problem });
    }
  });

// Results of a Send pressed again for an email already sent: nothing new to
// record in the audit log.
const repeats = new WeakSet<object>();

type Sent = {
  id: string;
  /** It had already been sent, and not as it reads now. */
  changed?: true;
};

/**
 * The email this form's id already sent, or null when it sent none. A first
 * try can go out and its answer still be lost, so the second says when what's
 * sent now isn't what went. Someone else's is as good as not there.
 */
async function alreadySent(
  tx: Database,
  actor: Actor,
  input: z.output<typeof fields>,
): Promise<Sent | null> {
  const [row] = await tx
    .select()
    .from(groupEmails)
    .where(eq(groupEmails.id, input.id));
  if (!row) return null;
  if (row.sentByMemberId !== actor.memberId) throw new NotFound("That email");
  const rows = await tx
    .select()
    .from(groupEmailAudiences)
    .where(eq(groupEmailAudiences.groupEmailId, input.id));
  const { accountTypeIds, groupIds, positionIds } = input.audience;
  // The ids are unique across kinds, and their order isn't a change.
  const asked = new Set([...accountTypeIds, ...groupIds, ...positionIds]);
  const went = new Set(
    rows.map((r) => r.accountTypeId ?? r.groupId ?? r.positionId!),
  );
  const same =
    row.subject === input.subject &&
    row.body === sanitizeRichText(input.body) &&
    row.savedFilterId === (input.savedFilterId ?? null) &&
    asked.size === went.size &&
    [...asked].every((id) => went.has(id));
  return same ? { id: row.id } : { id: row.id, changed: true };
}

/**
 * Sends an email to everyone the audience covers now, each their own copy.
 * Members whose email bounces, or who have none, are left out and kept with
 * the email; the rest are fixed now, in batches, so a saved filter is
 * counted when it's sent.
 */
export const sendGroupEmail = defineAction({
  name: "group-email.send",
  input: fields,
  permission: "email-a-group",
  feature: "group-email",
  run: async ({ tx, actor, input }): Promise<Sent> => {
    const already = await alreadySent(tx, actor, input);
    if (already) {
      repeats.add(already);
      return already;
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
    const { to, skipped } = whoGetsIt(covered);
    if (!to.length) throw new InvalidInput("audience", NOBODY);
    const left = (reason: SkipReason) =>
      skipped.filter((m) => m.reason === reason).length;
    const [saved] = await tx
      .insert(groupEmails)
      .values({
        id: input.id,
        sentByMemberId: actor.memberId,
        subject: input.subject,
        body: sanitizeRichText(input.body),
        savedFilterId: input.savedFilterId ?? null,
        recipientCount: to.length,
        skippedBounced: left("bounces"),
        skippedNoEmail: left("no-email"),
      })
      // Another try with this form's id got in while this one was working.
      .onConflictDoNothing()
      .returning({ id: groupEmails.id });
    if (!saved) {
      const first = (await alreadySent(tx, actor, input))!;
      repeats.add(first);
      return first;
    }
    if (skipped.length) {
      await tx.insert(groupEmailSkipped).values(
        skipped.map((m) => ({
          groupEmailId: input.id,
          memberId: m.id,
          reason: m.reason,
        })),
      );
    }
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
    await queueInBatches(
      tx,
      {
        key: groupEmailKey(input.id),
        kind: GROUP_EMAIL_KIND,
        payload: { id: input.id },
      },
      to.map((m) => m.id),
    );
    return { id: input.id };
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
