import { budgetHolders } from "@/server/budgets";
import type { Database } from "@/server/db";
import { listMoneyTerms } from "@/server/dues";
import { listGroups, pickerMembers } from "@/server/groups";
import type { Access } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import type { BudgetChoices, Holder } from "./budget-dialog";

/** What New budget and "Who can see this" offer, for whoever keeps the ledger. */
export async function budgetChoices(
  db: Database,
  access: Access,
): Promise<BudgetChoices> {
  const [terms, groups, members, taken] = await Promise.all([
    listMoneyTerms(db),
    listGroups(db, null),
    profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
    budgetHolders(db),
  ]);
  const own = groups.filter((g) => !g.isTesters);
  const asGroups: Holder[] = own.map((g) => ({
    id: g.id,
    name: g.name,
    initials: "",
    detail: "",
    kind: "group",
  }));
  return {
    terms: terms.map((t) => ({ id: t.id, name: t.name })),
    holders: [
      ...asGroups,
      ...own.flatMap((g) =>
        g.positions.map((p): Holder => ({
          id: p.id,
          name: p.name,
          called: p.called,
          initials: "",
          detail: g.name,
          kind: "position",
        })),
      ),
    ],
    people: [...asGroups, ...members],
    taken,
  };
}
