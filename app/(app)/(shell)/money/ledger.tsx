"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Download,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EntryDetails } from "@/components/log/entry-panel";
import { Button } from "@/components/ui/button";
import {
  ActionBar,
  DetailsPanel,
  useOpenPanel,
} from "@/components/ui/details-panel";
import { DateFilter } from "@/components/ui/date-filter";
import { fieldClass } from "@/components/ui/field";
import { FilterChip } from "@/components/ui/filter-chip";
import { Select } from "@/components/ui/select";
import { TableScroll } from "@/components/ui/table-scroll";
import { TextCell } from "@/components/ui/text-cell";
import { TYPE } from "@/components/ui/type";
import {
  pressed,
  type LedgerSort,
  type LedgerSortColumn,
} from "@/lib/ledger-sort";
import { money } from "@/lib/money";
import { dayDate, shortDate } from "@/lib/term-dates";
import { TABLET_UP, useMedia } from "@/lib/use-media";
import { cn, within15s, couldnt } from "@/lib/utils";
import { ShowMore, TablePages } from "../list-paging";
import { TablePanel } from "../members/manage/table-panel";
import { downloadLedger } from "./actions";
import {
  EntryDialog,
  type BudgetOption,
  type LedgerEntryRow,
} from "./entry-dialog";
import { What } from "./what";

// The Ledger tab: money in and out, filtered by dates and category, with the
// totals and net over everything the filters match. The filters are in the
// address, so the server reads what's shown and Back keeps them. A row opens
// the entry in the details panel on tablet and desktop, with Edit and
// Delete… in its footer, and in the entry dialog on phones. The open entry is
// in the address too, so a copied link opens it.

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
  sort: LedgerSort;
  start: { from: string; to: string };
  /** Anything in the ledger at all, filters aside. */
  anyEntries: boolean;
  /** The first entry's place among those the filters match, and rows per page. */
  offset: number;
  size: number;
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
  const wide = useMedia(TABLET_UP);
  const [open, setOpen] = useState<ShownEntry | null>(null);
  const [opening, setOpening] = useState<"edit" | "delete">("edit");
  const openPanel = useOpenPanel();
  // The entry open in the details panel, from the address.
  const entryId = params.get("entry");
  const at = entryId ? v.entries.findIndex((e) => e.id === entryId) : -1;
  const shown = at >= 0 ? v.entries[at]! : null;
  const withEntry = (id: string | null) => {
    const next = new URLSearchParams(params);
    next.set("tab", "ledger");
    if (id) next.set("entry", id);
    else next.delete("entry");
    return `${path}?${next}`;
  };
  const openRow = (e: ShownEntry) => {
    if (wide) openPanel(withEntry(e.id));
    else {
      setOpening("edit");
      setOpen(e);
    }
  };
  // Edit or Delete… opened from the panel closes with it, so Back over the
  // dialog never leaves it open on a page whose panel has gone.
  const [panelEntry, setPanelEntry] = useState(entryId);
  if (panelEntry !== entryId) {
    setPanelEntry(entryId);
    if (wide && open && open.id === panelEntry) setOpen(null);
  }
  // Phones open a shared link's entry in the dialog.
  const dialog = open ?? (!wide ? shown : null);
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
    next.delete("show");
    for (const [k, val] of Object.entries(patch)) {
      if (val) next.set(k, val);
      else next.delete(k);
    }
    sent.current = next;
    router.replace(`${path}?${next}`, { scroll: false });
  };
  const otherDates = v.from !== v.start.from || v.to !== v.start.to;
  const changed = Number(otherDates) + Number(Boolean(v.category));
  const cleared = new URLSearchParams(params);
  cleared.set("tab", "ledger");
  for (const k of ["from", "to", "category", "page", "show"]) cleared.delete(k);
  // Counted so the date fields start again too: a day asked for just before
  // may never have shown in `v`, which is all they'd otherwise see change.
  const [clears, setClears] = useState(0);
  const clear = () => {
    setClears((n) => n + 1);
    go({ from: null, to: null, category: null });
  };
  const clearLink = {
    href: `${path}?${cleared}`,
    onClick: () => {
      setClears((n) => n + 1);
      sent.current = cleared;
    },
  };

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
        { download: true },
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
    } catch (error) {
      toast.error(couldnt("download the ledger", error));
    }
    setDownloading(false);
  }

  const dates = (native: boolean) => (
    <>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">From</span>
        <DateFilter
          key={`from-${clears}`}
          value={v.from}
          start={v.start.from}
          onChange={(from) => go({ from })}
          className={cn(fieldClass(), !native && "md:w-35 lg:w-40")}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">To</span>
        <DateFilter
          key={`to-${clears}`}
          value={v.to}
          start={v.start.to}
          onChange={(to) => go({ to })}
          className={cn(fieldClass(), !native && "md:w-35 lg:w-40")}
        />
      </label>
    </>
  );
  const sortButton = (column: LedgerSortColumn, label: string) => (
    <SortButton
      label={label}
      sorted={sortedBy(column, v.sort)}
      right={column !== "date"}
      onClick={() => {
        // The newest first is how it starts, so it isn't in the address.
        const next = pressed(column, v.sort);
        go({ sort: next === "date" ? null : next });
      }}
    />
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
        {/* After Category on desktop, and on a line of its own on tablets. */}
        {changed > 0 && <span className="order-last basis-full lg:hidden" />}
        {changed > 0 && (
          <ClearFilters
            {...clearLink}
            className="inline-flex items-center max-lg:order-last max-lg:min-h-11 lg:h-8"
          />
        )}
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
      {changed > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3 md:hidden">
          {v.category && (
            <FilterChip
              name="Category"
              value={v.category}
              onRemove={() => go({ category: null })}
            />
          )}
          {otherDates && (
            <FilterChip
              name="Dates"
              value={daysShown(v)}
              onRemove={() => {
                setClears((n) => n + 1);
                go({ from: null, to: null });
              }}
            />
          )}
          <ClearFilters {...clearLink} />
        </div>
      )}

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
          <TableScroll>
            <table className="w-full border-collapse text-left">
              <thead className="bg-canvas-subtle">
                <tr
                  className={cn(
                    "border-b border-border-default text-fg-muted",
                    TYPE.label,
                  )}
                >
                  {/* On phones, one column holds what it was for with the
                      rest under it, so nothing scrolls sideways. */}
                  <Th
                    sorted={sortedBy("date", v.sort)}
                    className="bg-canvas-subtle px-4 md:sticky md:left-0 md:z-10"
                  >
                    <span className="flex gap-3">
                      <span className="md:hidden">What</span>
                      {sortButton("date", "Date")}
                    </span>
                  </Th>
                  <Th className="max-md:hidden">What</Th>
                  <Th
                    sorted={sortedBy("amount", v.sort)}
                    className="text-right max-md:px-4 lg:hidden"
                  >
                    {sortButton("amount", "Amount")}
                  </Th>
                  <Th className="max-md:hidden">Category</Th>
                  <Th className="max-md:hidden">Budget</Th>
                  <Th
                    sorted={sortedBy("in", v.sort)}
                    className="text-right max-lg:hidden"
                  >
                    {sortButton("in", "In")}
                  </Th>
                  <Th
                    sorted={sortedBy("out", v.sort)}
                    className="text-right max-lg:hidden"
                  >
                    {sortButton("out", "Out")}
                  </Th>
                  <Th className="max-lg:hidden">Recorded by</Th>
                </tr>
              </thead>
              <tbody id="ledger-entries">
                {v.entries.map((e) => {
                  const out = e.direction === "out";
                  return (
                    <tr
                      key={e.id}
                      onClick={() => openRow(e)}
                      aria-current={e.id === shown?.id ? "true" : undefined}
                      className={cn(
                        "cursor-pointer border-b border-border-muted hover:bg-control-hover",
                        e.id === shown?.id && "bg-control-hover",
                      )}
                    >
                      <td
                        className={cn(
                          "px-4 py-2 md:sticky md:left-0 md:z-10 md:whitespace-nowrap",
                          e.id === shown?.id
                            ? "md:bg-control-hover"
                            : "md:bg-canvas",
                        )}
                      >
                        <button
                          type="button"
                          data-panel-row={e.id}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            openRow(e);
                          }}
                          className="text-left"
                        >
                          <What
                            className="md:hidden"
                            opens
                            note={e.note}
                            about={[
                              dayDate(e.date),
                              !v.category && e.category,
                              e.budgetName,
                            ]}
                          />
                          <span className="max-md:hidden">
                            {dayDate(e.date)}
                          </span>
                        </button>
                      </td>
                      <TextCell
                        text={e.note}
                        opens
                        className={cn(
                          "px-3 max-md:hidden lg:px-4",
                          TYPE.itemTitle,
                        )}
                      />
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums max-md:px-4 lg:hidden">
                        {money(out ? -e.amountCents : e.amountCents)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap max-md:hidden lg:px-4">
                        {e.category}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap max-md:hidden lg:px-4">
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
                    className="px-4 py-2 text-left md:sticky md:left-0 md:z-10 md:bg-canvas"
                  >
                    Total
                  </th>
                  <td className="max-md:hidden" />
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums max-md:px-4 lg:hidden">
                    {money(v.netCents)}
                  </td>
                  <td className="max-md:hidden" />
                  <td className="max-md:hidden" />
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
          </TableScroll>
        )}
      </section>

      {!wide && (
        <ShowMore
          offset={v.offset}
          shown={v.entries.length}
          total={v.count}
          rows="#ledger-entries button"
          things="entries"
        />
      )}
      <TablePages
        className="max-md:hidden"
        offset={v.offset}
        shown={v.entries.length}
        total={v.count}
        size={v.size}
      />

      {shown && wide && (
        <DetailsPanel
          row={shown.id}
          title={shown.note}
          fullPage={null}
          // Up and Down go through the page shown, so the position does too.
          position={`${at + 1} of ${v.entries.length}`}
          previous={at > 0 ? withEntry(v.entries[at - 1]!.id) : null}
          next={
            at < v.entries.length - 1 ? withEntry(v.entries[at + 1]!.id) : null
          }
          close={withEntry(null)}
        >
          <EntryDetails
            rows={[
              { label: "Date", value: dayDate(shown.date) },
              { label: "Category", value: shown.category },
              { label: "Budget", value: shown.budgetName ?? "–" },
              {
                label: shown.direction === "out" ? "Out" : "In",
                value: money(shown.amountCents),
              },
              { label: "Recorded by", value: shown.recordedBy || "–" },
            ]}
          />
          <ActionBar className="">
            <Button
              onClick={() => {
                setOpening("edit");
                setOpen(shown);
              }}
            >
              Edit
            </Button>
            <Button
              variant="danger-outline"
              onClick={() => {
                setOpening("delete");
                setOpen(shown);
              }}
            >
              Delete…
            </Button>
          </ActionBar>
        </DetailsPanel>
      )}

      {dialog && (
        <EntryDialog
          key={`${dialog.id}/${opening}`}
          open
          deleting={opening === "delete"}
          // A deleted entry leaves the address with the panel.
          onDeleted={() => router.replace(withEntry(null), { scroll: false })}
          onOpenChange={(o) => {
            if (o) return;
            setOpen(null);
            // A phone's shared link: the entry leaves the address too.
            if (!wide && entryId) {
              router.replace(withEntry(null), { scroll: false });
            }
          }}
          categories={categories}
          today={today}
          budgets={withOwn(budgets, dialog)}
          entry={dialog}
        />
      )}
    </div>
  );
}

function ClearFilters({
  className,
  ...link
}: {
  href: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Link
      {...link}
      replace
      scroll={false}
      className={cn("text-link", className)}
    >
      Clear filters
    </Link>
  );
}

/** "Feb 1 – Feb 28", with the years when they aren't the term's own. */
function daysShown({ from, to, start }: LedgerView): string {
  const year = (day: string) => day.slice(0, 4);
  const plain = year(from) === year(to) && year(from) === year(start.from);
  return [from, to]
    .map((day) => (plain ? shortDate(day).slice(0, -6) : shortDate(day)))
    .join(" – ");
}

type Sorted = "ascending" | "descending" | undefined;

const sortedBy = (column: LedgerSortColumn, sort: LedgerSort): Sorted =>
  sort === column
    ? "descending"
    : sort === `${column}-up`
      ? "ascending"
      : undefined;

function SortButton({
  label,
  sorted,
  right,
  onClick,
}: {
  label: string;
  sorted: Sorted;
  /** At the right edge of its column, over the figures. */
  right: boolean;
  onClick: () => void;
}) {
  const Icon = !sorted
    ? ArrowUpDown
    : sorted === "ascending"
      ? ArrowUp
      : ArrowDown;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative flex items-center gap-1 whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
        right && "ml-auto",
        sorted && "text-fg-default",
      )}
    >
      {label}
      <Icon aria-hidden className="size-3" />
    </button>
  );
}

function Th({
  children,
  sorted,
  className,
}: {
  children: ReactNode;
  sorted?: Sorted;
  className?: string;
}) {
  return (
    <th
      scope="col"
      aria-sort={sorted}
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
