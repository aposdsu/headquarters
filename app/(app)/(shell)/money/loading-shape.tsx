"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { useShell } from "../../_shell/nav";
import { chosenHere, TotalsGrid } from "./totals";

function Shape({ rows }: { rows: number }) {
  return (
    <div
      aria-hidden
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[60, 45, 70, 50, 65].slice(0, rows)} />
    </div>
  );
}

/** The totals' shapes while a tab that has them loads. */
export function TotalsShapes() {
  return (
    <>
      <Shape rows={3} />
      <Shape rows={2} />
    </>
  );
}

/** The loading tab, with its totals' shapes on the tabs that have them, so the table is where it'll stay. */
export function WithTotalsShapes({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const asked = useSearchParams().get("tab");
  const { moneyTotals } = useShell();
  // The ledger, budgets and the pages below Money have no totals beside them,
  // and someone who sees no dues opens on one of those.
  if (
    !moneyTotals ||
    pathname !== "/money" ||
    asked === "ledger" ||
    asked === "budgets"
  ) {
    return children;
  }
  const tab = asked === "dues-and-fees" ? asked : "who-owes";
  const choice = chosenHere.get(tab) ?? moneyTotals[tab];
  return (
    <TotalsGrid hidden={choice === "hidden"} boxes={<TotalsShapes />}>
      {children}
    </TotalsGrid>
  );
}
