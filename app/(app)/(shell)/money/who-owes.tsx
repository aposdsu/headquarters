"use client";

import { ArrowDown, ArrowUp, ListFilter, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { CopyContactButtons } from "@/components/copy-contact-buttons";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { ByWidth } from "@/components/ui/by-width";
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
import { TableScroll } from "@/components/ui/table-scroll";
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
import { TABLET_UP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { MoneyTerm, OweItem, OwesRow } from "@/server/dues";
import type { OwesTotals } from "@/server/who-owes";
import { copyEmails, downloadWhoOwes } from "./actions";
import { OwesTotalsBoxes, TotalsLayout, useTotals } from "./totals";

// Who owes what: every member charged this term or still owing, with what
// they owe, the figures right after the name, searchable and filtered by
// status and overdue, and the term's totals beside them. Every member who owes
// shows on one page. Rows open the member's account. While the store is on,
// Balance due counts store orders not paid too, and the Description names
// them. Phones get a list view in place of the table. An
// earlier term lists only what's still owed from that term. The file and Copy
// emails hold what the search and filters leave, whatever the page shows.

type Show = OwesShow;
type Column = "name" | "owed" | "next" | "description" | "status";

/** A member's row, with Owes counting their store orders not paid. */
export type WhoOwesRow = OwesRow & { storeCents: number };

const COLUMNS: { key: Column; label: string; money?: true }[] = [
  { key: "name", label: "Member" },
  { key: "owed", label: "Balance due", money: true },
  { key: "next", label: "Next due" },
  { key: "description", label: "Description" },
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
    case "description":
      return (r.items[0]?.name ?? "\uffff").toLocaleLowerCase();
    case "status":
      return r.status ?? "";
  }
};

/** What a phone's row says is owed: the first two things and how many more. */
function shortDescription(items: OweItem[]): string {
  const names = items.slice(0, 2).map((i) => i.name);
  if (items.length <= 2) return names.join(" and ");
  return `${names.join(", ")} and ${items.length - 2} more`;
}

/** A zero is a muted dash. */
function Cents({ cents, strong = false }: { cents: number; strong?: boolean }) {
  if (!cents) return <span className="text-fg-muted">–</span>;
  return <span className={cn(strong && "font-semibold")}>{money(cents)}</span>;
}

export function WhoOwes({
  rows,
  totals,
  today,
  term: { id: termId, name: termName },
  onlyTerm,
  canDownload,
  canCopyEmails,
}: {
  rows: WhoOwesRow[];
  /** What the boxes beside the table say. */
  totals: OwesTotals;
  today: string;
  term: Pick<MoneyTerm, "id" | "name">;
  /** An earlier term: only what's still owed from it. */
  onlyTerm: boolean;
  /** Holds "Download CSVs" as well as "Manage dues and fees": otherwise no button. */
  canDownload: boolean;
  /** Members' emails are something the viewer may see: otherwise no button. */
  canCopyEmails: boolean;
}) {
  const columns = COLUMNS;
  const tabletUp = useMedia(TABLET_UP);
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
  // The tab says how many owe, so the box counts only what lists other rows.
  const narrowed = Boolean(term) || filters > 0 || show !== "owe";
  const download = () => downloadWhoOwes(termId, listed);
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
          aria-label="Who owes what"
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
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
                  Nothing matches these filters.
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
            <ByWidth desktop={tabletUp} at="md">
              {(table) =>
                table ? (
                  <TableScroll>
                    <table className="w-full text-sm leading-5">
                      <thead className="bg-canvas-subtle text-xs leading-4.5 text-fg-muted">
                        <tr className="h-9 text-left">{columns.map(header)}</tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => (
                          <tr
                            key={r.memberId}
                            className="group relative min-h-11 border-t border-border-muted tabular-nums hover:bg-control-hover"
                          >
                            <td className="sticky left-0 z-10 bg-canvas px-4 py-2 align-top group-hover:bg-control-hover">
                              {/* The link covers the row: the pinned cell holds it,
                              so it's as wide as the table shows, not the cell. */}
                              <Link
                                href={`/money/members/${r.memberId}`}
                                prefetch={false}
                                className="flex items-center gap-2 after:absolute after:inset-y-0 after:left-0 after:w-[100cqw] md:whitespace-nowrap"
                              >
                                <MemberAvatar initials={r.initials} size={24} />
                                <span className="min-w-0 wrap-anywhere">
                                  {r.name}
                                </span>
                              </Link>
                            </td>
                            <td className="px-4 py-2 text-right align-top">
                              <Cents cents={r.owedCents} strong />
                            </td>
                            <td className="px-4 py-2 align-top whitespace-nowrap">
                              <NextDue row={r} today={today} />
                            </td>
                            <td className="px-4 py-2 align-top">
                              <Description items={r.items} />
                            </td>
                            <td className="px-4 py-2 align-top whitespace-nowrap">
                              {r.status ?? (
                                <span className="text-fg-muted">–</span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {show !== "paid" && (
                          <tr className="h-11 border-t border-border-default bg-canvas-subtle font-semibold tabular-nums">
                            <td className="sticky left-0 z-10 bg-canvas-subtle px-4 py-2">
                              Total
                            </td>
                            <td className="px-4 py-2 text-right">
                              <Cents cents={owed} />
                            </td>
                            <td />
                            <td />
                            <td />
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </TableScroll>
                ) : (
                  <ul aria-label="Members">
                    {shown.map((r) => (
                      <li
                        key={r.memberId}
                        className="relative flex min-h-11 items-start gap-3 border-t border-border-muted px-4 py-3 tabular-nums first:border-t-0 active:bg-control-hover"
                      >
                        <MemberAvatar initials={r.initials} size={24} />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <Link
                            href={`/money/members/${r.memberId}`}
                            prefetch={false}
                            className="min-w-0 truncate after:absolute after:inset-0"
                          >
                            {r.name}
                          </Link>
                          {r.items.length > 0 && (
                            <span className="text-xs leading-4.5 text-fg-muted">
                              {shortDescription(r.items)}
                            </span>
                          )}
                          {r.nextDue && (
                            <span className="text-xs leading-4.5">
                              <NextDue row={r} today={today} />
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-right">
                          <Cents cents={r.owedCents} strong />
                        </span>
                      </li>
                    ))}
                    {show !== "paid" && (
                      <li className="flex min-h-11 items-center justify-between border-t border-border-default bg-canvas-subtle px-4 py-2 font-semibold tabular-nums">
                        Total
                        <Cents cents={owed} />
                      </li>
                    )}
                  </ul>
                )
              }
            </ByWidth>
          )}
        </section>
      </div>
    </TotalsLayout>
  );
}

/** The earliest unpaid due date, with its Overdue or Due soon label. */
function NextDue({ row: r, today }: { row: WhoOwesRow; today: string }) {
  const label = r.overdue ? "Overdue" : dueLabel(r.nextDue, today);
  if (!r.nextDue) return <span className="text-fg-muted">–</span>;
  return (
    <span className="flex items-center gap-2">
      {dayDate(r.nextDue)}
      {label && (
        <StatusLabel variant={label === "Overdue" ? "danger" : "attention"}>
          {label}
        </StatusLabel>
      )}
    </span>
  );
}

/** What's owed, a line each; with more than one, each line has its amount. */
function Description({ items }: { items: OweItem[] }) {
  if (items.length === 0) return <span className="text-fg-muted">–</span>;
  return (
    <ul className="flex flex-col gap-1">
      {items.map((i, at) => (
        <li key={at} className="flex justify-between gap-4">
          <span className="min-w-0 wrap-anywhere">{i.name}</span>
          {items.length > 1 && (
            <span className="shrink-0 text-fg-muted">{money(i.cents)}</span>
          )}
        </li>
      ))}
    </ul>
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
