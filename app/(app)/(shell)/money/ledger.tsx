"use client";

import { BookOpen, Download, SlidersHorizontal } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn, within15s } from "@/lib/utils";
import { TablePanel } from "../members/manage/table-panel";
import { downloadLedger } from "./actions";
import {
  EntryDialog,
  type BudgetOption,
  type LedgerEntryRow,
} from "./entry-dialog";

// The Ledger tab: money in and out, filtered by dates and category, with the
// totals and net over everything the filters match. The filters are in the
// address, so the server reads what's shown and Back keeps them.

export type ShownEntry = LedgerEntryRow & {
  recordedBy: string;
  budgetName: string | null;
};

export type LedgerView = {
  entries: ShownEntry[];
  count: number;
  inCents: number;
  outCents: number;
  netCents: number;
  /** The filters as read, and the term's dates they start from. */
  from: string;
  to: string;
  category: string;
  start: { from: string; to: string };
  /** Anything in the ledger at all, filters aside. */
  anyEntries: boolean;
  page: number;
  pages: number;
};

const ALL = "\u0000all";

export function Ledger({
  view: v,
  categories,
  budgets,
  canDownload,
  today,
}: {
  view: LedgerView;
  categories: string[];
  /** This term's budgets. */
  budgets: BudgetOption[];
  canDownload: boolean;
  today: string;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState<ShownEntry | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [downloading, setDownloading] = useState(false);

  // Filters changed in quick succession (From, then To) each build on the
  // last one sent, not on an address that hasn't caught up yet.
  const sent = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    if (sent.current?.toString() === params.toString()) sent.current = null;
  }, [params]);
  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sent.current ?? params);
    next.set("tab", "ledger");
    next.delete("page");
    for (const [k, val] of Object.entries(patch)) {
      if (val) next.set(k, val);
      else next.delete(k);
    }
    sent.current = next;
    router.replace(`${path}?${next}`, { scroll: false });
  };
  const changed =
    Number(v.from !== v.start.from || v.to !== v.start.to) +
    Number(Boolean(v.category));
  const clear = () => go({ from: null, to: null, category: null });

  async function download() {
    if (downloading) return;
    setDownloading(true);
    try {
      const r = await within15s(
        downloadLedger({
          from: v.from || undefined,
          to: v.to || undefined,
          category: v.category || undefined,
        }),
        { read: true },
      );
      if (!r.ok) throw new Error(r.error);
      const url = URL.createObjectURL(
        new Blob([r.data.csv], { type: "text/csv;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = r.data.fileName;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${r.data.fileName}.`);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't download the ledger. Try again.");
    }
    setDownloading(false);
  }

  const dates = (native: boolean) => (
    <>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">From</span>
        <DateFilter
          value={v.from}
          onChange={(from) => go({ from })}
          className={cn(fieldClass(), !native && "md:w-[140px] lg:w-[160px]")}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">To</span>
        <DateFilter
          value={v.to}
          onChange={(to) => go({ to })}
          className={cn(fieldClass(), !native && "md:w-[140px] lg:w-[160px]")}
        />
      </label>
    </>
  );
  const categoryOptions = [
    { value: ALL, label: "All categories" },
    ...categories.map((c) => ({ value: c, label: c })),
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end gap-2 max-md:hidden">
        {dates(false)}
        {/* On tablets it gives up width, so Download CSV stays on the row. */}
        <label className="flex max-w-[200px] min-w-[140px] flex-1 flex-col gap-1 lg:w-[200px] lg:flex-none">
          <span className="font-semibold" id="ledger-category">
            Category
          </span>
          <Select
            aria-labelledby="ledger-category"
            value={v.category || ALL}
            onChange={(c) => go({ category: c === ALL ? null : c })}
            options={categoryOptions}
            className="w-full"
          />
        </label>
        {canDownload && (
          <Button className="ml-auto" busy={downloading} onClick={download}>
            <Download aria-hidden />
            Download CSV
          </Button>
        )}
      </div>
      <div className="flex gap-2 md:hidden">
        <div className="flex-1 [&_button]:w-full">
          <TablePanel
            wide={false}
            title="Filter"
            open={filtering}
            onOpenChange={setFiltering}
            button={
              <Button>
                <SlidersHorizontal aria-hidden />
                Filter
                {changed > 0 && <span>{changed}</span>}
              </Button>
            }
          >
            {/* Native fields in the panel: their lists open in place. */}
            <div className="flex flex-col gap-3">
              {dates(true)}
              <label className="flex flex-col gap-1">
                <span className="font-semibold">Category</span>
                <select
                  value={v.category}
                  onChange={(e) => go({ category: e.target.value || null })}
                  className={fieldClass()}
                >
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </TablePanel>
        </div>
        {canDownload && (
          <Button
            size="icon"
            aria-label="Download CSV"
            busy={downloading}
            onClick={download}
          >
            <Download aria-hidden />
          </Button>
        )}
      </div>

      <section
        aria-label="Ledger"
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 className={TYPE.sectionTitle}>
            {v.count} {v.count === 1 ? "entry" : "entries"}
          </h2>
          <span
            className={cn("ml-auto text-fg-muted tabular-nums", TYPE.small)}
          >
            Net {money(v.netCents)}
          </span>
        </div>
        {/* With no filter changed there's nothing to clear: an empty term
            gets the box's empty state, not "Nothing matches". */}
        {!v.anyEntries || (v.count === 0 && changed === 0) ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <BookOpen aria-hidden className="size-6 text-fg-muted" />
            <p className="font-semibold">Nothing in the ledger yet</p>
            <p className="max-w-sm text-fg-muted">
              Record money in and out, like fundraising or supplies. Dues
              payments aren&rsquo;t added here automatically.
            </p>
          </div>
        ) : v.count === 0 ? (
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
            Nothing matches these filters.
            <button type="button" onClick={clear} className="text-link">
              Clear filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead className="bg-canvas-subtle">
                <tr
                  className={cn(
                    "border-b border-border-default text-fg-muted",
                    TYPE.label,
                  )}
                >
                  <Th className="sticky left-0 bg-canvas-subtle">Date</Th>
                  <Th>What</Th>
                  <Th className="text-right lg:hidden">Amount</Th>
                  <Th>Category</Th>
                  <Th>Budget</Th>
                  <Th className="text-right max-lg:hidden">In</Th>
                  <Th className="text-right max-lg:hidden">Out</Th>
                  <Th className="max-lg:hidden">Recorded by</Th>
                </tr>
              </thead>
              <tbody>
                {v.entries.map((e) => {
                  const out = e.direction === "out";
                  return (
                    <tr
                      key={e.id}
                      onClick={() => setOpen(e)}
                      className="cursor-pointer border-b border-border-muted hover:bg-control-hover"
                    >
                      <td className="sticky left-0 bg-canvas px-4 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setOpen(e);
                          }}
                          className="text-left"
                        >
                          {dayDate(e.date)}
                        </button>
                      </td>
                      <td className={cn("px-3 py-2 lg:px-4", TYPE.itemTitle)}>
                        {e.note}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums lg:hidden">
                        {money(out ? -e.amountCents : e.amountCents)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap lg:px-4">
                        {e.category}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap lg:px-4">
                        {e.budgetName ?? "–"}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums max-lg:hidden">
                        {out ? "–" : money(e.amountCents)}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums max-lg:hidden">
                        {out ? money(e.amountCents) : "–"}
                      </td>
                      <td className="px-4 py-2 max-lg:hidden">
                        {e.recordedBy || "–"}
                      </td>
                    </tr>
                  );
                })}
                <tr className="font-semibold">
                  <th
                    scope="row"
                    className="sticky left-0 bg-canvas px-4 py-2 text-left"
                  >
                    Total
                  </th>
                  <td className="px-3 py-2 lg:px-4" />
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums lg:hidden">
                    {money(v.netCents)}
                  </td>
                  <td className="px-3 py-2 lg:px-4" />
                  <td className="px-3 py-2 lg:px-4" />
                  <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums max-lg:hidden">
                    {money(v.inCents)}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums max-lg:hidden">
                    {money(v.outCents)}
                  </td>
                  <td className="max-lg:hidden" />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      {v.pages > 1 && (
        <nav
          aria-label="Pages"
          className="mt-4 flex items-center justify-between gap-2"
        >
          <Button disabled={v.page <= 1} onClick={() => goPage(v.page - 1)}>
            Previous
          </Button>
          <span className={cn("text-fg-muted", TYPE.small)}>
            Page {v.page} of {v.pages}
          </span>
          <Button
            disabled={v.page >= v.pages}
            onClick={() => goPage(v.page + 1)}
          >
            Next
          </Button>
        </nav>
      )}

      {open && (
        <EntryDialog
          key={open.id}
          open
          onOpenChange={(o) => !o && setOpen(null)}
          categories={categories}
          today={today}
          budgets={withOwn(budgets, open)}
          entry={open}
        />
      )}
    </div>
  );

  function goPage(page: number) {
    const next = new URLSearchParams(params);
    next.set("tab", "ledger");
    next.set("page", String(page));
    router.replace(`${path}?${next}`, { scroll: false });
  }
}

/** A date field that shows what was picked while the page catches up. */
function DateFilter({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string | null) => void;
  className: string;
}) {
  const [shown, setShown] = useState(value);
  const [from, setFrom] = useState(value);
  if (from !== value) {
    setFrom(value);
    setShown(value);
  }
  return (
    <input
      type="date"
      value={shown}
      onChange={(e) => {
        setShown(e.target.value);
        onChange(e.target.value || null);
      }}
      className={className}
    />
  );
}

function Th({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <th
      scope="col"
      className={cn(
        "h-9 px-3 font-semibold whitespace-nowrap lg:px-4",
        className,
      )}
    >
      {children}
    </th>
  );
}

/** This term's budgets, plus the entry's own when it's from another term. */
function withOwn(budgets: BudgetOption[], e: ShownEntry): BudgetOption[] {
  if (!e.budgetId || budgets.some((b) => b.id === e.budgetId)) return budgets;
  // Its figures aren't loaded, so it never warns of going over.
  return [
    ...budgets,
    { id: e.budgetId, name: e.budgetName!, cents: Infinity, spentCents: 0 },
  ];
}
