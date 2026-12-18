import { notFound } from "next/navigation";
import { connection } from "next/server";
import { BudgetList } from "../../../(app)/(shell)/money/budgets/list";
import { MoneyExamples } from "./examples";

// Test-only: the money field in its states and the budget meters, for the
// screenshot tests.
const budget = (name: string, spentCents: number) => ({
  id: name,
  termId: "term",
  name,
  kind: "group" as const,
  groupId: name,
  positionId: null,
  cents: 50000,
  spentCents,
  leftCents: Math.max(0, 50000 - spentCents),
  overCents: Math.max(0, spentCents - 50000),
});
export const instant = false;
export default async function MoneyExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Money components</h1>
      <MoneyExamples />
      <div data-testid="budgets">
        <BudgetList
          budgets={[
            budget("Service Committee", 24000),
            budget("Social Committee", 53500),
          ]}
          term="Spring 2027"
          all
        />
      </div>
    </main>
  );
}
