"use client";

import { ArrowDown, ArrowUp, ListFilter, Search, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type MouseEvent } from "react";
import { CopyContactButtons } from "@/components/copy-contact-buttons";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, fieldClass } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { dueLabel } from "@/lib/due-label";
import { money } from "@/lib/money";
import {
  filterOwes,
  owesHeading,
  type OwesFilters,
  type OwesShow,
} from "@/lib/report-filters";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import type { MoneyTerm, OwesRow } from "@/server/dues";
import type { OwesTotals } from "@/server/who-owes";
import { copyEmails, downloadWhoOwes } from "./actions";
import { OwesTotalsBoxes, TotalsLayout, useTotals } from "./totals";

// Who owes what: every member charged this term or still owing, with what
// they owe, the figures right after the name, searchable and filtered by
// status and overdue, and the term's totals beside them. Every member who owes
// shows on one page. Rows open the member's account. While the store is on,
// Owes counts store orders not paid too, and the Store column shows them. An
// earlier term lists only what's still owed from that term. The file and Copy
// emails hold what the search and filters leave, whatever the page shows.

type Show = OwesShow;
type Column = "name" | "owed" | "next" | "dues" | "fees" | "store" | "status";

/** A member's row, with Owes counting their store orders not paid. */
export type WhoOwesRow = OwesRow & { storeCents: number };

const COLUMNS: { key: Column; label: string; money?: true }[] = [
  { key: "name", label: "Member" },
  { key: "owed", label: "Owes", money: true },
  { key: "next", label: "Next due" },
  { key: "dues", label: "Dues", money: true },
  { key: "fees", label: "Fees", money: true },
  { key: "store", label: "Store", money: true },
  { key: "status", label: "Status" },
];

const value = (r: WhoOwesRow, c: Column): string | number => {
  switch (c) {
    case "name":
      return r.name.toLocaleLowerCase();
    case "owed":
      return r.owedCents;
    case "next":
      return r.nextDue ?? "9999";
    case "dues":
      return r.duesCents;
    case "fees":
      return r.feesCents;
    case "store":
      return r.storeCents;
    case "status":
      return r.status ?? "";
  }
};

/**
 * A click anywhere on a member's row opens their account, as the name's link
 * does: the pinned name column keeps that link from covering the row. The link
 * gets the click with its keys, so Ctrl still opens a new tab.
 */
function openFromRow(e: MouseEvent<HTMLTableRowElement>) {
  if ((e.target as Element).closest("a, button, input, label, select")) return;
  // Letting go after selecting an amount to copy isn't opening the row.
  if (window.getSelection()?.toString()) return;
  const { ctrlKey, metaKey, shiftKey } = e;
  e.currentTarget.querySelector("a")?.dispatchEvent(
    new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey,
      metaKey,
      shiftKey,
    }),
  );
}

/** A zero is a muted dash. */
function Cents({ cents, strong = false }: { cents: number; strong?: boolean }) {
  if (!cents) return <span className="text-fg-muted">–</span>;
  return <span className={cn(strong && "font-semibold")}>{money(cents)}</span>;
}

export function WhoOwes({
  rows,
  totals,
  store,
  today,
  term: { id: termId, name: termName },
  onlyTerm,
  canDownload,
  canCopyEmails,
}: {
  rows: WhoOwesRow[];
  /** What the boxes beside the table say. */
  totals: OwesTotals;
  /** Whether store orders are counted, which adds the Store column. */
  store: boolean;
  today: string;
  term: Pick<MoneyTerm, "id" | "name">;
  /** An earlier term: only what's still owed from it. */
  onlyTerm: boolean;
  /** Holds "Download CSVs" as well as "Manage dues and fees": otherwise no button. */
  canDownload: boolean;
  /** Members' emails are something the viewer may see: otherwise no button. */
  canCopyEmails: boolean;
}) {
  const columns = COLUMNS.filter((c) => store || c.key !== "store");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [show, setShow] = useState<Show>("owe");
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({
    by: "owed",
    down: true,
  });

  const { hidden } = useTotals();
  const everyone = useMemo(
    () => filterOwes(rows, { show: "everyone" }),
    [rows],
  );
  const statuses = useMemo(
    () =>
      [
        ...new Map(
          everyone.flatMap((r) =>
            r.accountTypeId && r.status
              ? [[r.accountTypeId, r.status] as const]
              : [],
          ),
        ),
      ].sort((a, b) => a[1].localeCompare(b[1])),
    [everyone],
  );
  const statusName = statuses.find(([id]) => id === status)?.[1] ?? "";
  const counts = {
    owe: filterOwes(rows, { show: "owe" }).length,
    paid: filterOwes(rows, { show: "paid" }).length,
    everyone: everyone.length,
  };
  const term = search.trim().toLocaleLowerCase();
  const listed: OwesFilters = {
    search,
    show,
    accountTypeId: status || undefined,
    overdueOnly: overdue,
  };
  const shown = filterOwes(rows, listed).sort((a, b) => {
    const x = value(a, sort.by);
    const y = value(b, sort.by);
    const order = x < y ? -1 : x > y ? 1 : 0;
    return (sort.down ? -order : order) || a.name.localeCompare(b.name);
  });
  const total = (pick: (r: WhoOwesRow) => number) =>
    shown.reduce((s, r) => s + pick(r), 0);
  const owed = total((r) => r.owedCents);
  const filters = Number(Boolean(status)) + Number(overdue);
  const download = () => downloadWhoOwes(termId, listed);
  const copyButton = canCopyEmails && shown.length > 0 && (
    <CopyContactButtons
      fields={["email"]}
      copy={() => copyEmails(termId, listed)}
    />
  );
  const clear = () => {
    setStatus("");
    setOverdue(false);
    setSearch("");
  };

  const header = (c: (typeof COLUMNS)[number]) => {
    const on = sort.by === c.key;
    return (
      <th
        key={c.key}
        aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined}
        className={cn(
          "px-4 font-semibold whitespace-nowrap",
          c.money && "text-right",
          c.key === "name" && "sticky left-0 z-10 bg-canvas-subtle",
        )}
      >
        <button
          type="button"
          onClick={() =>
            setSort(
              on
                ? { by: c.key, down: !sort.down }
                : {
                    by: c.key,
                    down:
                      c.key !== "name" &&
                      c.key !== "next" &&
                      c.key !== "status",
                  },
            )
          }
          className="inline-flex items-center gap-1 hover:text-fg-default"
        >
          {c.label}
          {on &&
            (sort.down ? (
              <ArrowDown aria-hidden className="size-3" />
            ) : (
              <ArrowUp aria-hidden className="size-3" />
            ))}
        </button>
      </th>
    );
  };

  return (
    <TotalsLayout
      boxes={
        <OwesTotalsBoxes
          term={termName}
          totals={totals}
          download={
            canDownload && (
              <DownloadCsvButton
                label="Download CSV"
                download={download}
                className="w-full"
              />
            )
          }
        />
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1 md:max-w-[320px]">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
            />
            <input
              type="search"
              aria-label="Search members"
              placeholder="Search members"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={cn(fieldClass(), "pl-9")}
            />
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <Button>
                <ListFilter aria-hidden />
                Filter
                {filters > 0 && <Counter>{filters}</Counter>}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="flex w-72 flex-col gap-4 p-4"
            >
              <Field id="owes-status" label="Status">
                {(props) => (
                  <Select
                    {...props}
                    value={status || "all"}
                    onChange={(v) => setStatus(v === "all" ? "" : v)}
                    options={[
                      // Placeholder copy, not yet worded by the designer.
                      { value: "all", label: "Any status" },
                      ...statuses.map(([id, name]) => ({
                        value: id,
                        label: name,
                      })),
                    ]}
                  />
                )}
              </Field>
              <CheckboxRow checked={overdue} onCheckedChange={setOverdue}>
                Overdue only
              </CheckboxRow>
            </PopoverContent>
          </Popover>
        </div>
        {filters > 0 && (
          <div className="flex flex-wrap gap-2">
            {status && (
              <Chip
                onRemove={() => setStatus("")}
                label={`Status ${statusName}`}
              />
            )}
            {overdue && (
              <Chip onRemove={() => setOverdue(false)} label="Overdue only" />
            )}
          </div>
        )}

        <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
            <h2 className={cn(TYPE.sectionTitle, "tabular-nums")}>
              {owesHeading(show, shown, onlyTerm ? termName : undefined)}
            </h2>
            <span className="ml-auto flex items-center gap-2">
              {/* Its box is hidden; on phones it never is. */}
              {hidden && canDownload && (
                <span className="max-md:hidden">
                  <DownloadCsvButton download={download} />
                </span>
              )}
              <span className="max-md:hidden">{copyButton}</span>
              <span className={cn("text-fg-muted", TYPE.small)} id="owes-show">
                Show
              </span>
              <Select
                aria-labelledby="owes-show"
                value={show}
                onChange={(v) => setShow(v as Show)}
                className="w-40"
                options={[
                  { value: "owe", label: `Owe (${counts.owe})` },
                  { value: "paid", label: `Paid up (${counts.paid})` },
                  { value: "everyone", label: `Everyone (${counts.everyone})` },
                ]}
              />
            </span>
          </div>
          {copyButton && (
            <div className="border-b border-border-muted px-4 py-2 md:hidden">
              {copyButton}
            </div>
          )}
          {shown.length === 0 ? (
            <p className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
              {filters || term ? (
                <>
                  Nothing matches these filters.
                  <button type="button" onClick={clear} className="text-link">
                    Clear filters
                  </button>
                </>
              ) : show === "owe" ? (
                onlyTerm ? (
                  // Placeholder copy, not yet worded by the designer.
                  `Nobody still owes anything from ${termName}.`
                ) : (
                  "Nobody owes anything."
                )
              ) : show === "paid" ? (
                "Nobody has paid up yet."
              ) : (
                "No dues or fees this term yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm leading-5">
                <thead className="bg-canvas-subtle text-xs leading-[18px] text-fg-muted">
                  <tr className="h-9 text-left">{columns.map(header)}</tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const label = r.overdue
                      ? "Overdue"
                      : dueLabel(r.nextDue, today);
                    return (
                      <tr
                        key={r.memberId}
                        onClick={openFromRow}
                        className="group relative h-11 cursor-pointer border-t border-border-muted tabular-nums hover:bg-control-hover"
                      >
                        <td className="sticky left-0 z-10 bg-canvas px-4 py-2 group-hover:bg-control-hover">
                          <Link
                            href={`/money/members/${r.memberId}`}
                            prefetch={false}
                            className="flex items-center gap-2 whitespace-nowrap after:absolute after:inset-0"
                          >
                            <MemberAvatar initials={r.initials} size={24} />
                            {r.name}
                          </Link>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Cents cents={r.owedCents} strong />
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          {r.nextDue ? (
                            <span className="flex items-center gap-2">
                              {dayDate(r.nextDue)}
                              {label && (
                                <StatusLabel
                                  variant={
                                    label === "Overdue" ? "danger" : "attention"
                                  }
                                >
                                  {label}
                                </StatusLabel>
                              )}
                            </span>
                          ) : (
                            <span className="text-fg-muted">–</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Cents cents={r.duesCents} />
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Cents cents={r.feesCents} />
                        </td>
                        {store && (
                          <td className="px-4 py-2 text-right">
                            <Cents cents={r.storeCents} />
                          </td>
                        )}
                        <td className="px-4 py-2 whitespace-nowrap">
                          {r.status ?? <span className="text-fg-muted">–</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {show !== "paid" && (
                    <tr className="h-11 border-t border-border-default bg-canvas-subtle font-semibold tabular-nums">
                      <td className="sticky left-0 z-10 bg-canvas-subtle px-4 py-2">
                        Total
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Cents cents={owed} />
                      </td>
                      <td />
                      <td className="px-4 py-2 text-right">
                        <Cents cents={total((r) => r.duesCents)} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Cents cents={total((r) => r.feesCents)} />
                      </td>
                      {store && (
                        <td className="px-4 py-2 text-right">
                          <Cents cents={total((r) => r.storeCents)} />
                        </td>
                      )}
                      <td />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </TotalsLayout>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex h-7 items-center gap-1 rounded-full border border-border-default pr-1 pl-3 text-xs">
      {label}
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={onRemove}
        className="flex size-5 items-center justify-center rounded-full hover:bg-control-hover"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}
