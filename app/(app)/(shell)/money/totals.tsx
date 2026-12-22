"use client";

import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import type { OwesTotals } from "@/server/who-owes";
import { saveTotals } from "./actions";

// The boxes of totals beside Who owes what: a column on desktop, above the
// table on tablets and phones. The button that hides them sits in the page
// header, outside the tab, so the two share the choice through this context.

const TotalsContext = createContext<{
  hidden: boolean;
  toggle: () => void;
} | null>(null);

export function TotalsProvider({
  hidden: initiallyHidden,
  children,
}: {
  hidden: boolean;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState(initiallyHidden);
  const toggle = () => {
    setHidden(!hidden);
    // The page already shows the choice; a failed save only loses it for the
    // next visit.
    saveTotals(hidden ? "shown" : "hidden").catch(() => {});
  };
  return <TotalsContext value={{ hidden, toggle }}>{children}</TotalsContext>;
}

export function useTotals() {
  const totals = useContext(TotalsContext);
  if (!totals) throw new Error("Put this inside TotalsProvider.");
  return totals;
}

/** "Hide totals" / "Show totals", on tablets and desktop. */
export function TotalsToggle() {
  const { hidden, toggle } = useTotals();
  return (
    <Button className="max-md:hidden" onClick={toggle}>
      {hidden ? (
        <PanelRightOpen aria-hidden />
      ) : (
        <PanelRightClose aria-hidden />
      )}
      {hidden ? "Show totals" : "Hide totals"}
    </Button>
  );
}

type Row = { name: string; figure: string; strong?: boolean };

function TotalsBox({
  id,
  title,
  rows,
  children,
}: {
  id: string;
  title: string;
  rows: Row[];
  children?: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h2
        id={id}
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        {title}
      </h2>
      <dl>
        {rows.map((r) => (
          <div
            key={r.name}
            className="flex justify-between gap-2 border-border-muted px-4 py-2 not-first:border-t"
          >
            <dt className="min-w-0 break-words text-fg-muted">{r.name}</dt>
            <dd
              className={cn(
                "shrink-0 text-right tabular-nums",
                r.strong && "font-semibold",
              )}
            >
              {r.figure}
            </dd>
          </div>
        ))}
      </dl>
      {children}
    </section>
  );
}

export function OwesTotalsColumn({
  term,
  totals: t,
  download,
}: {
  /** The term's name. */
  term: string;
  totals: OwesTotals;
  /** "Download CSV", for someone who may. */
  download?: ReactNode;
}) {
  const { hidden } = useTotals();
  const beyond = [
    { name: "Earlier terms", cents: t.earlierCents },
    { name: "Later terms", cents: t.laterCents },
    { name: "Store orders", cents: t.storeCents },
  ].filter((r) => r.cents > 0);
  return (
    <aside
      aria-label="Totals"
      className={cn(
        "grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2 lg:col-start-2 lg:row-start-1 lg:grid-cols-1",
        // Phones have no button to bring them back.
        hidden && "md:hidden",
      )}
    >
      <TotalsBox
        id="term-totals"
        title={term}
        rows={[
          { name: "Billed", figure: money(t.billedCents) },
          { name: "Paid", figure: money(t.paidCents) },
          {
            name: "Still owed",
            figure: money(t.leftCents),
            strong: beyond.length === 0,
          },
          ...beyond.map((r) => ({ name: r.name, figure: money(r.cents) })),
          ...(beyond.length
            ? [
                {
                  name: "Owed in all",
                  figure: money(t.inAllCents),
                  strong: true,
                },
              ]
            : []),
        ]}
      >
        {download && (
          <div className="border-t border-border-muted p-4">{download}</div>
        )}
      </TotalsBox>
      {t.due.length > 0 && (
        <TotalsBox
          id="term-due-dates"
          title="Due dates"
          rows={t.due.map((d) => ({ name: d.name, figure: dayDate(d.on) }))}
        />
      )}
      {t.overdue.members > 0 && (
        <TotalsBox
          id="term-overdue"
          title="Overdue"
          rows={[
            { name: "Members", figure: String(t.overdue.members) },
            {
              name: "Owed",
              figure: money(t.overdue.cents),
              strong: true,
            },
          ]}
        />
      )}
    </aside>
  );
}
