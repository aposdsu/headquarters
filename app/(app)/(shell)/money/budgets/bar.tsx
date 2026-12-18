import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { BudgetSummary } from "@/server/budgets";

// A budget's meter: the 8px bar of what's spent, then what's spent of what,
// and what's left or how far over.

export const spentOf = (b: BudgetSummary) =>
  `${money(b.spentCents)} of ${money(b.cents)} spent`;

export function BudgetLabel({ budget: b }: { budget: BudgetSummary }) {
  return (
    <StatusLabel variant={b.overCents ? "danger" : "success"}>
      {b.overCents ? "Over budget" : "Within budget"}
    </StatusLabel>
  );
}

export function BudgetBar({ budget: b }: { budget: BudgetSummary }) {
  return (
    <>
      <span
        aria-hidden
        className="mt-2 block h-2 overflow-hidden rounded-full bg-progress-track"
      >
        <span
          className={cn(
            "block h-full rounded-full",
            b.overCents ? "bg-progress-fill-danger" : "bg-accent-emphasis",
          )}
          style={{
            width: `${Math.min(100, (b.spentCents / b.cents) * 100)}%`,
          }}
        />
      </span>
      <span
        className={cn(
          "mt-2 flex flex-wrap justify-between gap-x-4 tabular-nums",
          TYPE.small,
        )}
      >
        <span>{spentOf(b)}</span>
        <span
          className={
            b.overCents ? "font-semibold text-danger-fg" : "text-fg-muted"
          }
        >
          {b.overCents
            ? `Over by ${money(b.overCents)}`
            : `${money(b.leftCents)} left`}
        </span>
      </span>
    </>
  );
}
