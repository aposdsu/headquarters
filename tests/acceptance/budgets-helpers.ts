// Helpers for the budget specs. Every test makes its own group and positions,
// so parallel tests never fight over a term's one budget per group. Budgets are
// arranged through the actions, so only the tests about the forms drive them.
import { getDb } from "../../server/db/index.ts";
import { groups, positions } from "../../server/db/schema.ts";
import { THIS_TERM, tag } from "./roster-helpers";

export { THIS_TERM, tag };

/** A group of its own (with one position) for one test. */
export async function makeBudgetGroup(prefix = "Committee") {
  const db = getDb();
  const t = tag();
  const name = `${prefix} ${t}`;
  const [group] = await db
    .insert(groups)
    .values({ name })
    .returning({ id: groups.id });
  const [position] = await db
    .insert(positions)
    .values({ groupId: group!.id, name: `Helper ${t}` })
    .returning({ id: positions.id });
  return { id: group!.id, name, positionId: position!.id };
}

async function actions() {
  const specifier = "../../server/actions/budgets.ts";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (await import(specifier)) as any;
}

/** A $500.00 budget for the group this term, created by `actor`. */
export async function arrangeBudget(
  actor: { id: string },
  group: { id: string; name: string },
  cents = 50000,
) {
  const r = await (
    await actions()
  ).createBudget(
    getDb(),
    { memberId: actor.id },
    { termId: THIS_TERM, groupId: group.id, name: group.name, cents },
  );
  if (!r.ok) throw new Error(`Creating a budget failed: ${JSON.stringify(r)}`);
  return r.data.id as string;
}

/** Lets exactly these members see the budget (besides those who see all). */
export async function arrangeViewers(
  actor: { id: string },
  budgetId: string,
  memberIds: string[],
) {
  const r = await (
    await actions()
  ).setBudgetAudience(
    getDb(),
    { memberId: actor.id },
    {
      budgetId,
      holdersCanSee: false,
      execBoardCanSee: false,
      people: { groupIds: [], memberIds },
    },
  );
  if (!r.ok) throw new Error(`Setting viewers failed: ${JSON.stringify(r)}`);
}
