import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  budgetAudiences,
  budgets,
  groups,
  ledgerEntries,
  members,
  terms,
} from "../db/schema.ts";
import type { Database } from "../db/index.ts";
import { isPresident } from "../budgets.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { loadPositionNames } from "../position-names.ts";
import { defineAction, Forbidden, InvalidInput, NotFound } from "./define.ts";

// Budgets' changes: whoever has "Manage the ledger" gives a group or a
// position money for a term, changes it, deletes it, and chooses who else
// sees it. The President may choose who sees it too.

const PERMISSION = "manage-the-ledger";
const FEATURE = "ledger";

const name = z
  .string()
  .trim()
  .min(1)
  // Placeholder copy, not yet worded by the designer.
  .max(100, "Keep the name to 100 characters or fewer.");
const cents = z
  .number()
  .int()
  // Placeholder copy, not yet worded by the designer.
  .positive("Enter more than $0.00.")
  .max(100_000_000);

const recorded = (summary: string) => (_input: unknown, r: Named | null) =>
  r && { summary, recordType: "budget", recordId: r.id, recordName: r.name };
type Named = { id: string; name: string };
const NAMED = {
  id: budgets.id,
  name: budgets.name,
  positionId: budgets.positionId,
};

/** The group or position the budget is for, which must still exist. */
async function holderName(
  tx: Database,
  input: { groupId?: string; positionId?: string },
): Promise<string> {
  if (input.positionId) {
    const names = await loadPositionNames(tx, { deleted: false });
    const name = names.get(input.positionId);
    if (!name) throw new NotFound("That position");
    return name;
  }
  const [found] = await tx
    .select({ name: groups.name })
    .from(groups)
    .where(and(eq(groups.id, input.groupId!), isNull(groups.deletedAt)));
  if (!found) throw new NotFound("That group");
  return found.name;
}

/** The changed budget as the audit log names it. */
async function named(
  tx: Database,
  { positionId, ...budget }: Named & { positionId: string | null },
): Promise<Named> {
  const called = positionId && (await loadPositionNames(tx)).get(positionId);
  return { ...budget, name: called || budget.name };
}

const people = z.object({
  groupIds: z.array(z.uuid()).max(100),
  memberIds: z.array(z.uuid()).max(1000),
});

/** Replaces who else sees a budget, refusing anyone who doesn't exist. */
async function savePeople(
  tx: Database,
  budgetId: string,
  chosen: z.output<typeof people>,
) {
  const groupIds = [...new Set(chosen.groupIds)];
  const memberIds = [...new Set(chosen.memberIds)];
  for (const id of groupIds) await holderName(tx, { groupId: id });
  for (const id of memberIds) {
    const [found] = await tx
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, id));
    if (!found) throw new NotFound("That member");
  }
  await tx
    .delete(budgetAudiences)
    .where(eq(budgetAudiences.budgetId, budgetId));
  const added = [
    ...groupIds.map((groupId) => ({ budgetId, groupId })),
    ...memberIds.map((memberId) => ({ budgetId, memberId })),
  ];
  if (added.length) await tx.insert(budgetAudiences).values(added);
}

export const createBudget = defineAction({
  name: "budgets.create",
  input: z
    .object({
      id: z.uuid().optional(),
      termId: z.uuid(),
      groupId: z.uuid().optional(),
      positionId: z.uuid().optional(),
      name,
      cents,
      // Who can see it; left out, the chair or holders and nobody else.
      holdersCanSee: z.boolean().optional(),
      execBoardCanSee: z.boolean().optional(),
      people: people.optional(),
    })
    .refine((i) => Boolean(i.groupId) !== Boolean(i.positionId), {
      message: "Choose a group or a position.",
      path: ["groupId"],
    }),
  permission: PERMISSION,
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const [term] = await tx
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const holder = await holderName(tx, input);
    const called = input.positionId ? holder : input.name;
    const [row] = await tx
      .insert(budgets)
      .values({
        id: input.id,
        termId: input.termId,
        groupId: input.groupId ?? null,
        positionId: input.positionId ?? null,
        name: input.name,
        cents: input.cents,
        holdersCanSee: input.holdersCanSee,
        execBoardCanSee: input.execBoardCanSee,
        createdByMemberId: actor.memberId,
      })
      .onConflictDoNothing()
      .returning({ id: budgets.id });
    if (row) {
      if (input.people) await savePeople(tx, row.id, input.people);
      return { id: row.id, name: called, made: true };
    }
    // A retried create finds its own budget; anything else is a second one.
    if (input.id) {
      const [same] = await tx
        .select({ id: budgets.id })
        .from(budgets)
        .where(eq(budgets.id, input.id));
      if (same) return { id: same.id, name: called, made: false };
    }
    throw new InvalidInput(
      input.groupId ? "groupId" : "positionId",
      `${holder} already has a ${term.name} budget.`,
    );
  },
  audit: (input, r) => recorded("Created a budget")(input, r.made ? r : null),
});

export const updateBudget = defineAction({
  name: "budgets.update",
  input: z.object({ budgetId: z.uuid(), name: name.optional(), cents }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [row] = await tx
      .update(budgets)
      .set({ name: input.name, cents: input.cents })
      .where(eq(budgets.id, input.budgetId))
      .returning(NAMED);
    if (!row) throw new NotFound("That budget");
    return named(tx, row);
  },
  audit: recorded("Changed a budget"),
});

export const deleteBudget = defineAction({
  name: "budgets.delete",
  input: z.object({ budgetId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    // Its spending stays in the ledger, without a budget.
    await tx
      .update(ledgerEntries)
      .set({ budgetId: null })
      .where(eq(ledgerEntries.budgetId, input.budgetId));
    const [row] = await tx
      .delete(budgets)
      .where(eq(budgets.id, input.budgetId))
      .returning(NAMED);
    if (!row) throw new NotFound("That budget");
    return named(tx, row);
  },
  audit: recorded("Deleted a budget"),
});

export const setBudgetAudience = defineAction({
  name: "budgets.set-audience",
  input: z.object({
    budgetId: z.uuid(),
    holdersCanSee: z.boolean(),
    execBoardCanSee: z.boolean(),
    people,
  }),
  // Manage the ledger, or the President: which one is only known by reading.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, PERMISSION) && !(await isPresident(tx, actor.memberId))) {
      throw new Forbidden();
    }
    const [row] = await tx
      .update(budgets)
      .set({
        holdersCanSee: input.holdersCanSee,
        execBoardCanSee: input.execBoardCanSee,
      })
      .where(eq(budgets.id, input.budgetId))
      .returning(NAMED);
    if (!row) throw new NotFound("That budget");
    await savePeople(tx, row.id, input.people);
    return named(tx, row);
  },
  audit: recorded("Changed who can see a budget"),
});
