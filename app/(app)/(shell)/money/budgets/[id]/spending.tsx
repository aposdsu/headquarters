"use client";

import { useState } from "react";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import { EntryDialog, type BudgetOption } from "../../entry-dialog";

// The budget's Spending box: the ledger entries against it, with their total.
// Below the desktop width, the category sits under what it was for.

type Entry = {
  id: string;
  amountCents: number;
  date: string;
  category: string;
  note: string;
};

export function Spending({
  entries,
  budgetId,
  keeps,
}: {
  entries: Entry[];
  budgetId: string;
  /** For whoever keeps the ledger: rows then open the entry. */
  keeps: {
    categories: string[];
    today: string;
    options: BudgetOption[];
  } | null;
}) {
  const [open, setOpen] = useState<Entry | null>(null);
  const total = entries.reduce((sum, e) => sum + e.amountCents, 0);
  return (
    <section
      aria-label="Spending"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>Spending</h2>
        <Counter>{entries.length}</Counter>
      </div>
      {entries.length === 0 ? (
        <p className="px-4 py-3 text-fg-muted">Nothing spent yet.</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <thead className="bg-canvas-subtle">
            <tr
              className={cn(
                "border-b border-border-default text-fg-muted",
                TYPE.label,
              )}
            >
              <th scope="col" className="h-9 px-4 font-semibold">
                Date
              </th>
              <th scope="col" className="px-3 font-semibold">
                What
              </th>
              <th scope="col" className="px-3 font-semibold max-lg:hidden">
                Category
              </th>
              <th scope="col" className="px-4 text-right font-semibold">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr
                key={e.id}
                onClick={keeps ? () => setOpen(e) : undefined}
                className={cn(
                  "border-b border-border-muted",
                  keeps && "cursor-pointer hover:bg-control-hover",
                )}
              >
                <td className="px-4 py-2 whitespace-nowrap">
                  {keeps ? (
                    <button type="button" className="text-left">
                      {dayDate(e.date)}
                    </button>
                  ) : (
                    dayDate(e.date)
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className={TYPE.itemTitle}>{e.note}</span>
                  <span
                    className={cn("block text-fg-muted lg:hidden", TYPE.small)}
                  >
                    {e.category}
                  </span>
                </td>
                <td className="px-3 py-2 max-lg:hidden">{e.category}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums">
                  {money(e.amountCents)}
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <th scope="row" className="px-4 py-2 text-left">
                Total
              </th>
              <td />
              <td className="max-lg:hidden" />
              <td className="px-4 py-2 text-right tabular-nums">
                {money(total)}
              </td>
            </tr>
          </tbody>
        </table>
      )}
      {open && keeps && (
        <EntryDialog
          key={open.id}
          open
          onOpenChange={(o) => !o && setOpen(null)}
          categories={keeps.categories}
          today={keeps.today}
          budgets={keeps.options}
          entry={{ ...open, direction: "out", budgetId }}
        />
      )}
    </section>
  );
}
