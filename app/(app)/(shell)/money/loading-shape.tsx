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
export function TableShape({ busy = true }: { busy?: boolean }) {
  return (
    <div
      aria-busy={busy || undefined}
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <div className="h-9 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[60, 45, 70, 50, 65]} />
    </div>
  );
}

/** A bar of a skeleton row. */
const BAR =
  "h-3 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none";

/** Balances on a phone: five rows of its list, which has no header. */
function ListShape() {
  return (
    <div
      aria-hidden
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      {[55, 40, 65, 45, 60].map((width) => (
        <div
          key={width}
          className="flex items-start gap-3 border-border-muted px-4 py-3 not-first:border-t"
        >
          <div className="size-10 shrink-0 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none" />
          <div className="flex min-w-0 flex-1 flex-col gap-2 py-1">
            <div className={BAR} style={{ width: `${width}%` }} />
            <div className={BAR} style={{ width: `${width + 20}%` }} />
          </div>
          <div className={`${BAR} mt-1 w-12 shrink-0`} />
        </div>
      ))}
    </div>
  );
}

/**
 * The shape of the tab Money opens on: Balances' list on a phone, else a
 * table's. Another tab keeps the table's.
 */
export function MoneyShape() {
  const { seesDues } = useShell();
  if (!seesDues || (opening.tab && opening.tab !== "who-owes")) {
    return <TableShape />;
  }
  return (
    <div aria-busy>
      <div className="md:hidden">
        <ListShape />
      </div>
      <div className="max-md:hidden">
        <TableShape busy={false} />
      </div>
    </div>
  );
}

/**
 * Balances' shape, the tab Money opens on: the totals' beside the table's,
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
