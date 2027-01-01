import type { Database } from "../db/index.ts";
import {
  accountTypes,
  requirementTargets,
  requirementTerms,
  termStarts,
} from "../db/schema.ts";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { termToCopy } from "../term-source.ts";
import { now } from "../clock.ts";
import { recordAudit } from "../audit-record.ts";
import { HQ } from "../audit-kinds.ts";
import { type Term } from "./term-timing.ts";
import { canCopy } from "./copy-eligibility.ts";
import {
  type Choices,
  type Named,
  keepDecided,
  loadChoices,
  startsTicked,
} from "./carry-choices.ts";

export const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The requirements alone, when a term is made current before its first day. */
export async function carryRequirementsEarly(
  tx: Database,
  term: Term,
  byMemberId: string,
): Promise<void> {
  const [start] = await tx
    .select()
    .from(termStarts)
    .where(eq(termStarts.termId, term.id))
    .for("update");
  const from = await termToCopy(tx);
  if (start.requirementsCarriedAt || !canCopy(term.id, from)) return;
  const at = now();
  const audit = await carryRequirements(
    tx,
    term,
    from,
    await loadChoices(tx, term.id),
  );
  await tx
    .update(termStarts)
    .set({
      requirementsCarriedAt: at,
      requirementsCarriedByMemberId: byMemberId,
    })
    .where(eq(termStarts.termId, term.id));
  for (const entry of audit) await recordAudit(tx, HQ, entry, at);
}

/** Each requirement with its required amounts, but nobody's adjustment. */
export async function carryRequirements(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const had = await tx
    .select({ requirementId: requirementTerms.requirementId })
    .from(requirementTerms)
    .where(eq(requirementTerms.termId, from.id));
  const decided = had.map((r) => ({
    ...r,
    carry: choices(r) ?? startsTicked.requirement(),
  }));
  await keepDecided(tx, term.id, "requirements", decided);
  const wanted = decided.filter((d) => d.carry);
  if (!wanted.length) return [];
  // One already set for the new term keeps the amounts it was given.
  const carried = await tx
    .insert(requirementTerms)
    .values(
      wanted.map(({ requirementId }) => ({ requirementId, termId: term.id })),
    )
    .onConflictDoNothing()
    .returning({ id: requirementTerms.requirementId });
  if (!carried.length) return [];
  const amounts = await tx
    .select({
      requirementId: requirementTargets.requirementId,
      accountTypeId: requirementTargets.accountTypeId,
      amount: requirementTargets.amount,
    })
    .from(requirementTargets)
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, requirementTargets.accountTypeId),
    )
    .where(
      and(
        eq(requirementTargets.termId, from.id),
        inArray(
          requirementTargets.requirementId,
          carried.map((c) => c.id),
        ),
        isNull(accountTypes.deletedAt),
      ),
    );
  if (amounts.length) {
    await tx
      .insert(requirementTargets)
      .values(amounts.map((a) => ({ ...a, termId: term.id })));
  }
  return [
    {
      action: "requirements.carry-over",
      summary: `Carried ${plural(carried.length, "requirement", "requirements")} over to ${term.name}`,
      recordType: "term",
      recordId: term.id,
      recordName: term.name,
    },
  ];
}
