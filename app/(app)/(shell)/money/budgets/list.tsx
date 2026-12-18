import { Wallet } from "lucide-react";
import Link from "next/link";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { BudgetSummary } from "@/server/budgets";
import { BudgetBar, BudgetLabel, spentOf } from "./bar";

// The Budgets tab: one meter row per budget the member sees, with the total
// over those.

export function BudgetList({
  budgets,
  term,
  all,
}: {
  budgets: BudgetSummary[];
  term: string;
  /** This member sees every budget, and keeps them. */
  all: boolean;
}) {
  const total = `${money(sum(budgets, "spentCents"))} of ${money(sum(budgets, "cents"))} spent`;
  return (
    <>
      {budgets.length > 0 && (
        <p
          className={cn(
            "mb-2 text-fg-muted tabular-nums md:hidden",
            TYPE.small,
          )}
        >
          {total}
        </p>
      )}
      <section
        aria-label={`${term} budgets`}
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 className={TYPE.sectionTitle}>{term} budgets</h2>
          <Counter>{budgets.length}</Counter>
          {budgets.length > 0 && (
            <span
              className={cn(
                "ml-auto text-fg-muted tabular-nums max-md:hidden",
                TYPE.small,
              )}
            >
              {total}
            </span>
          )}
        </div>
        {budgets.length === 0 ? (
          all ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <Wallet aria-hidden className="size-6 text-fg-muted" />
              <p className="font-semibold">No budgets for {term}</p>
              <p className="max-w-sm text-fg-muted">
                Give a group or a position money to spend this term.
              </p>
            </div>
          ) : (
            <p className="px-4 py-3 text-fg-muted">
              No budgets you can see for {term}.
            </p>
          )
        ) : (
          <ul>
            {budgets.map((b) => (
              <li
                key={b.id}
                className="relative border-border-muted px-4 py-3 not-first:border-t hover:bg-control-hover"
              >
                <span className="flex items-center gap-2">
                  {/* The link covers the whole row, and reads as the row does. */}
                  <Link
                    href={`/money/budgets/${b.id}`}
                    aria-label={`${b.name}, ${spentOf(b)}, ${b.overCents ? "over budget" : "within budget"}`}
                    className={cn(
                      "after:absolute after:inset-0",
                      TYPE.itemTitle,
                    )}
                  >
                    {b.name}
                  </Link>
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    {b.kind === "group" ? "Group" : "Position"}
                  </span>
                  <span className="ml-auto">
                    <BudgetLabel budget={b} />
                  </span>
                </span>
                <BudgetBar budget={b} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

const sum = (list: BudgetSummary[], key: "spentCents" | "cents") =>
  list.reduce((total, b) => total + b[key], 0);
