import { requireFeature } from "@/server/features/page";
import MoneyPage from "../../(tabs)/page";

// The Money page's Budgets tab, at an address of its own.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function BudgetsPage({ searchParams }: Props) {
  await requireFeature("ledger");
  return (
    <MoneyPage
      searchParams={searchParams.then((q) => ({ ...q, tab: "budgets" }))}
    />
  );
}
