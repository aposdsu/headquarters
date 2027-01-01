"use client";

import { ArrowDown, ArrowUp, ListFilter, X } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { CopyContactButtons } from "@/components/copy-contact-buttons";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { dueLabel } from "@/lib/due-label";
import { money } from "@/lib/money";
import {
  filterOwes,
  type OwesFilters,
  type OwesShow,
} from "@/lib/report-filters";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import type { MoneyTerm, OwesRow } from "@/server/dues";
import type { OwedItem, OwesTotals } from "@/server/who-owes";
import { copyEmails, downloadWhoOwes } from "./actions";
import { OwesTotalsBoxes, TotalsLayout, useTotals } from "./totals";

// Balances: every member charged this term or still owing, with what they owe
// and what for, searchable and filtered by status and overdue, and the term's
// totals beside them. Every member who owes shows on one page. Rows open the
// member's account. While the store is on, store orders not paid count too. An
// earlier term lists only what's still owed from that term. The file and Copy
// emails hold what the search and filters leave, whatever the page shows.
//
// It's a table, which drops its date and status under the name where its own
// box is narrow, and a list of rows on phones and wherever the box is too
// narrow for a table at all. The list has its totals under it on phones.

type Show = OwesShow;
type Column = "name" | "owed" | "next" | "status";

/** A member's row: the balance counts their store orders not paid. */
export type WhoOwesRow = OwesRow & { items: OwedItem[] };

const LABELS: Record<Column, string> = {
  name: "Member",
  owed: "Balance due",
  next: "Next due",
  status: "Status",
};

// Cells the table only has room for while its box is wide.
const WIDE_ONLY = "hidden @min-[47.5rem]:table-cell";

const value = (r: WhoOwesRow, c: Column): string | number => {
  switch (c) {
    case "name":
      return r.name.toLocaleLowerCase();
    case "owed":
      return r.owedCents;
    case "next":
      return r.nextDue ?? "9999";
    case "status":
      return r.status ?? "";
  }
};

/** A zero is a muted dash. */
function Cents({ cents }: { cents: number }) {
  if (!cents) return <span className="text-fg-muted">–</span>;
  return money(cents);
}

/** Each thing owed on its own line, with its amount when there are several. */
function Item({ item, several }: { item: OwedItem; several: boolean }) {
  return (
    <li className="wrap-anywhere">
      {item.name}
      {several && (
        <>
          {" "}
          <span className="whitespace-nowrap">· {money(item.cents)}</span>
        </>
      )}
    </li>
  );
}

const overdueLabel = (r: WhoOwesRow, today: string) =>
  r.overdue ? "Overdue" : dueLabel(r.nextDue, today);

function DueStatus({ label }: { label: "Overdue" | "Due soon" }) {
  return (
    <StatusLabel variant={label === "Overdue" ? "danger" : "attention"}>
      {label}
    </StatusLabel>
  );
}

/** The next due date under a name, with its label before it. */
function DueLine({
  row,
  today,
  id,
  className,
}: {
  row: WhoOwesRow;
  today: string;
  id?: string;
  className?: string;
}) {
  if (!row.nextDue) return null;
  const label = overdueLabel(row, today);
  return (
    <span
      id={id}
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      {label && <DueStatus label={label} />}
      <span className={cn(!label && "text-fg-muted")}>
        {label ? "" : "Due "}
        {dayDate(row.nextDue)}
      </span>
    </span>
  );
}

/** A member as a row of the list: the whole of it opens their account. */
function PhoneRow({ row, today }: { row: WhoOwesRow; today: string }) {
  const id = useId();
  const more = row.items.length - 2;
  const several = row.items.length > 1;
  return (
    // Only the name is in the link, which is stretched over the row: its name
    // is then all the text the link shows.
    <li className="relative flex items-start gap-3 border-border-muted px-4 py-3 tabular-nums not-first:border-t hover:bg-control-hover">
      <MemberAvatar initials={row.initials} size={40} />
      <div className="min-w-0 flex-1">
        {/* The amount goes under a name too long to share its line. */}
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <Link
            href={`/money/members/${row.memberId}`}
            prefetch={false}
            aria-describedby={`${id}-amount ${id}-items ${id}-due`}
            className={cn(
              "min-w-0 wrap-anywhere after:absolute after:inset-0",
              TYPE.itemTitle,
            )}
          >
            {row.name}
          </Link>
          <span
            id={`${id}-amount`}
            className={cn("ml-auto font-semibold", TYPE.body)}
          >
            <Cents cents={row.owedCents} />
          </span>
        </div>
        <div id={`${id}-items`} className={cn("text-fg-muted", TYPE.small)}>
          <ul>
            {row.items.slice(0, 2).map((item) => (
              <Item key={item.key} item={item} several={several} />
            ))}
          </ul>
          {more > 0 && <span className="block">and {more} more</span>}
        </div>
        <DueLine
          row={row}
          today={today}
          id={`${id}-due`}
          className={cn("mt-1", TYPE.small)}
        />
      </div>
    </li>
  );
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
  /** Whether store orders are counted. */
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
  const owed = shown.reduce((s, r) => s + r.owedCents, 0);
  // A list has no sort control: always the largest balance first.
  const listRows = [...shown].sort(
    (a, b) => b.owedCents - a.owedCents || a.name.localeCompare(b.name),
  );
  const filters = Number(Boolean(status)) + Number(overdue);
  // The tab says how many owe, so the box counts only what lists other rows.
  const narrowed = Boolean(term) || filters > 0 || show !== "owe";
  const download = () => downloadWhoOwes(termId, listed);
  const clear = () => {
    setStatus("");
    setOverdue(false);
    setSearch("");
  };

  const sortButton = (key: Column, className?: string) => {
    const on = sort.by === key;
    return (
      <button
        type="button"
        onClick={() =>
          setSort(
            on
              ? { by: key, down: !sort.down }
              : { by: key, down: key === "owed" },
          )
        }
        className={cn(
          "inline-flex items-center gap-1 text-left font-semibold hover:text-fg-default",
          className,
        )}
      >
        {LABELS[key]}
        {on &&
          (sort.down ? (
            <ArrowDown aria-hidden className="size-3 shrink-0" />
          ) : (
            <ArrowUp aria-hidden className="size-3 shrink-0" />
          ))}
      </button>
    );
  };
  const sorted = (key: Column) =>
    sort.by === key ? (sort.down ? "descending" : "ascending") : undefined;

  return (
    <TotalsLayout
      listFirst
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
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            label="Search members"
            className="min-w-32 flex-1 md:max-w-[320px]"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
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
          {/* A line of its own on phones. */}
          <div className="flex flex-wrap items-center gap-2 max-md:basis-full md:contents">
            <Select
              aria-label="Show"
              value={show}
              onChange={(v) => setShow(v as Show)}
              className="w-38 max-md:min-w-38 max-md:flex-1"
              options={[
                { value: "owe", closed: "Owe", label: `Owe (${counts.owe})` },
                {
                  value: "paid",
                  closed: "Paid up",
                  label: `Paid up (${counts.paid})`,
                },
                {
                  value: "everyone",
                  closed: "Everyone",
                  label: `Everyone (${counts.everyone})`,
                },
              ]}
            />
            <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {canCopyEmails && shown.length > 0 && (
                <CopyContactButtons
                  fields={["email"]}
                  copy={() => copyEmails(termId, listed)}
                />
              )}
              {/* Its box is hidden; on phones it never is. */}
              {hidden && canDownload && (
                <span className="max-md:hidden">
                  <DownloadCsvButton download={download} />
                </span>
              )}
            </span>
          </div>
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

        <section
          aria-label="Balances"
          className="@container overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          {narrowed && shown.length > 0 && (
            <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-2">
              <h2 className={cn(TYPE.sectionTitle, "tabular-nums")}>
                {shown.length} {shown.length === 1 ? "member" : "members"}
              </h2>
            </div>
          )}
          {shown.length === 0 ? (
            <p className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
              {filters || term ? (
                <>
                  No results.
                  <button type="button" onClick={clear} className="text-link">
                    Clear filters
                  </button>
                </>
              ) : show === "owe" ? (
                onlyTerm ? (
                  `No balances due from ${termName}.`
                ) : (
                  "No balances due."
                )
              ) : show === "paid" ? (
                "None paid in full."
              ) : (
                "No dues or fees this term yet."
              )}
            </p>
          ) : (
            <>
              <table className="w-full text-sm leading-5 max-md:hidden @max-[22.5rem]:hidden">
                <thead className="bg-canvas-subtle text-xs leading-4.5 text-fg-muted">
                  <tr className="h-9 text-left">
                    <th
                      aria-sort={sorted("name")}
                      className="px-3 @min-[47.5rem]:px-4"
                    >
                      <span className="flex flex-wrap items-center gap-x-3">
                        {sortButton("name")}
                        {sortButton("next", "@min-[47.5rem]:hidden")}
                      </span>
                    </th>
                    <th
                      aria-sort={sorted("owed")}
                      className="px-3 text-right whitespace-nowrap @max-[30rem]:whitespace-normal @min-[47.5rem]:px-4"
                    >
                      {sortButton("owed")}
                    </th>
                    <th
                      aria-sort={sorted("next")}
                      className={cn("px-4 whitespace-nowrap", WIDE_ONLY)}
                    >
                      {sortButton("next")}
                    </th>
                    <th className="px-3 font-semibold @min-[47.5rem]:w-full @min-[47.5rem]:px-4">
                      Description
                    </th>
                    <th
                      aria-sort={sorted("status")}
                      className={cn("px-4", WIDE_ONLY)}
                    >
                      {sortButton("status")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const label = overdueLabel(r, today);
                    return (
                      <tr
                        key={r.memberId}
                        className="relative h-11 border-t border-border-muted align-top tabular-nums hover:bg-control-hover"
                      >
                        <td className="px-3 py-3 @min-[47.5rem]:px-4">
                          <div className="max-w-55 min-w-20 @min-[47.5rem]:min-w-40">
                            {/* The link covers the row. */}
                            <Link
                              href={`/money/members/${r.memberId}`}
                              prefetch={false}
                              className="flex items-start gap-2 after:absolute after:inset-0"
                            >
                              <MemberAvatar initials={r.initials} size={24} />
                              <span className="min-w-0 wrap-anywhere">
                                {r.name}
                              </span>
                            </Link>
                            <div className="mt-1 text-xs leading-4.5 @min-[47.5rem]:hidden">
                              <DueLine row={r} today={today} />
                              {r.status && (
                                <span className="block wrap-anywhere text-fg-muted">
                                  {r.status}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold whitespace-nowrap @min-[47.5rem]:px-4">
                          <Cents cents={r.owedCents} />
                        </td>
                        <td
                          className={cn(
                            "px-4 py-3 whitespace-nowrap",
                            WIDE_ONLY,
                          )}
                        >
                          {r.nextDue ? (
                            <span className="flex items-center gap-2">
                              {dayDate(r.nextDue)}
                              {label && <DueStatus label={label} />}
                            </span>
                          ) : (
                            <span className="text-fg-muted">–</span>
                          )}
                        </td>
                        <td className="px-3 py-3 @min-[47.5rem]:px-4">
                          {r.items.length ? (
                            <ul className="min-w-32 @min-[47.5rem]:min-w-50">
                              {r.items.map((item) => (
                                <Item
                                  key={item.key}
                                  item={item}
                                  several={r.items.length > 1}
                                />
                              ))}
                            </ul>
                          ) : (
                            <span className="text-fg-muted">–</span>
                          )}
                        </td>
                        <td className={cn("px-4 py-3", WIDE_ONLY)}>
                          <div className="max-w-32 wrap-anywhere">
                            {r.status ?? (
                              <span className="text-fg-muted">–</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {show !== "paid" && (
                    <tr className="h-11 border-t border-border-default bg-canvas-subtle font-semibold tabular-nums">
                      <td className="px-3 py-2 @min-[47.5rem]:px-4">Total</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap @min-[47.5rem]:px-4">
                        <Cents cents={owed} />
                      </td>
                      <td className={WIDE_ONLY} />
                      <td />
                      <td className={WIDE_ONLY} />
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="md:hidden @max-[22.5rem]:block">
                <ul>
                  {listRows.map((r) => (
                    <PhoneRow key={r.memberId} row={r} today={today} />
                  ))}
                </ul>
                {show !== "paid" && (
                  <div
                    className={cn(
                      "flex flex-wrap justify-between gap-x-3 border-t border-border-default bg-canvas-subtle px-4 py-3 font-semibold tabular-nums",
                      TYPE.body,
                    )}
                  >
                    <span>Total</span>
                    <span className="ml-auto">
                      <Cents cents={owed} />
                    </span>
                  </div>
                )}
              </div>
            </>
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
