"use client";

import type { ReactNode } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { useShell } from "../../_shell/nav";
import { lastSeen, opening, TotalsGrid } from "./totals";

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

/** A tab's table: its header, its column row and 5 rows. */
export function TableShape() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <div className="h-9 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[60, 45, 70, 50, 65]} />
    </div>
  );
}

/**
 * Who owes what's shape, the tab Money opens on: the totals' beside the table's,
 * so the table is where it'll stay. Someone who sees no dues opens on a tab
 * without totals, and the Ledger has none, so those are the table's alone.
 */
export function BesideTotals({ children }: { children: ReactNode }) {
  const { seesDues } = useShell();
  if (!seesDues || opening.tab === "ledger") return children;
  const tab = opening.tab === "dues-and-fees" ? "dues-and-fees" : "who-owes";
  return (
    <TotalsGrid
      hidden={lastSeen.get(tab) === "hidden"}
      listFirst={tab === "who-owes"}
      boxes={<TotalsShapes />}
    >
      {children}
    </TotalsGrid>
  );
}
