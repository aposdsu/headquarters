"use client";

import { PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import type { DueDate, DuesTotals } from "@/server/dues";
import type { OwesTotals } from "@/server/who-owes";
import { saveTotals } from "./actions";

// The boxes of totals beside Balances and Dues and fees: a column on desktop,
// above the tab on tablets and phones, except Balances, whose list comes first
// on phones. The button that hides them sits
// in the page header, outside the tab, so the two share the choice through this
// context.

export type TotalsTab = "who-owes" | "dues-and-fees";
export type TotalsChoice = "shown" | "hidden";

/**
 * Each tab's choice as the page last showed it, for the loading screen before
 * its next visit. Kept here so no other page has to read it.
 */
export const lastSeen = new Map<TotalsTab, TotalsChoice>();

/**
 * The tab being opened from another, until it has. The loading screen reads it
 * here, because it can't wait for the address.
 */
export const opening: { tab: string | null } = { tab: null };

const TotalsContext = createContext<{
  hidden: boolean;
  toggle: () => void;
} | null>(null);

export function TotalsProvider({
  tab,
  hidden: initiallyHidden,
  children,
}: {
  /** Whose choice this is: each tab keeps its own. */
  tab: TotalsTab;
  hidden: boolean;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState(initiallyHidden);
  useEffect(() => {
    lastSeen.set(tab, hidden ? "hidden" : "shown");
  }, [tab, hidden]);
  const toggle = () => {
    const choice = hidden ? "shown" : "hidden";
    setHidden(!hidden);
    // The page already shows the choice; a failed save only loses it for the
    // next visit.
    saveTotals(tab, choice).catch(() => {});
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

type Row = {
  /** Tells rows apart when two names can match; the name without it. */
  key?: string;
  name: string;
  figure: string;
  strong?: boolean;
  /** Something wrong with them, in red. */
  danger?: boolean;
  /** The figure is a few words, which wrap beside the name. */
  words?: boolean;
};

export function TotalsBox({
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
          // Where the name's longest word and the figure don't fit side by
          // side, the figure goes under the name. Words as a figure wrap
          // beside the name instead, the same way round.
          <div
            key={r.key ?? r.name}
            className="flex flex-wrap justify-between gap-x-2 border-border-muted px-4 py-2 not-first:border-t"
          >
            <dt
              className={cn(
                "min-w-0 break-words text-fg-muted",
                !r.words && "grow basis-[min-content]",
              )}
            >
              {r.name}
            </dt>
            <dd
              className={cn(
                "ml-auto max-w-full min-w-0 text-right break-words tabular-nums",
                r.words && "grow basis-[min-content]",
                (r.strong || r.danger) && "font-semibold",
                r.danger && "text-danger-fg",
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

/** A tab with its totals beside it, or alone while they're hidden. */
export function TotalsLayout(props: {
  boxes: ReactNode;
  listFirst?: boolean;
  children: ReactNode;
}) {
  const { hidden } = useTotals();
  return <TotalsGrid hidden={hidden} {...props} />;
}

export function TotalsGrid({
  hidden,
  boxes,
  after,
  listFirst = false,
  children,
}: {
  hidden: boolean;
  boxes: ReactNode;
  /** A box under the others on desktop, and under the tab below it. */
  after?: ReactNode;
  /**
   * On phones the boxes follow the tab, so its list is seen without scrolling
   * past them. The order in the page follows, for a screen reader too.
   */
  listFirst?: boolean;
  children: ReactNode;
}) {
  const aside = (
    <aside
      aria-label="Totals"
      className={cn(
        // Two across only while each box would be 15rem wide, so larger text
        // stacks them.
        "grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-[repeat(auto-fit,minmax(min(100%,max(15rem,calc(50%-0.5rem))),1fr))] lg:col-start-2 lg:row-start-1 lg:grid-cols-1",
        listFirst && "md:max-lg:order-first",
        // Phones have no button to bring them back.
        hidden && "md:hidden",
      )}
    >
      {boxes}
    </aside>
  );
  return (
    <div
      className={cn(
        "grid grid-cols-1 items-start gap-4",
        !hidden && "lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6",
        after && "lg:grid-rows-[auto_1fr]",
      )}
    >
      {!listFirst && aside}
      <div
        className={cn(
          "min-w-0 lg:col-start-1 lg:row-start-1",
          after && "lg:row-span-2",
        )}
      >
        {children}
      </div>
      {listFirst && aside}
      {after && (
        <div className="min-w-0 lg:col-start-2 lg:row-start-2">{after}</div>
      )}
    </div>
  );
}

function DueDatesBox({ due }: { due: DueDate[] }) {
  return (
    due.length > 0 && (
      <TotalsBox
        id="term-due-dates"
        title="Due dates"
        rows={due.map((d) => ({
          key: d.key,
          name: d.name,
          figure: dayDate(d.on),
        }))}
      />
    )
  );
}

export function DuesTotalsBoxes({
  term,
  totals: t,
}: {
  /** The term's name. */
  term: string;
  totals: DuesTotals;
}) {
  return (
    <>
      <TotalsBox
        id="term-totals"
        title={term}
        rows={[
          { name: "Dues billed", figure: money(t.duesCents) },
          { name: "Fees billed", figure: money(t.feesCents) },
          // Set before anyone has them: there's nobody to count yet.
          ...(t.paidInFull?.of === 0
            ? []
            : [
                {
                  name: "Paid in full",
                  figure: t.paidInFull
                    ? `${t.paidInFull.members} of ${t.paidInFull.of}`
                    : "–",
                  strong: true,
                },
              ]),
        ]}
      />
      <DueDatesBox due={t.due} />
    </>
  );
}

export function OwesTotalsBoxes({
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
  const beyond = [
    { name: "Earlier terms", cents: t.earlierCents },
    { name: "Later terms", cents: t.laterCents },
    { name: "Store orders", cents: t.storeCents },
  ].filter((r) => r.cents > 0);
  return (
    <>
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
      <DueDatesBox due={t.due} />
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
    </>
  );
}
