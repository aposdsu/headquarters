"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { CopyContactButtons } from "@/components/copy-contact-buttons";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { attendedWords } from "@/lib/attended-words";
import { formatDuration } from "@/lib/duration";
import { money } from "@/lib/money";
import {
  filterProgress,
  type ProgressFilters,
  type ProgressShow,
} from "@/lib/report-filters";
import { cn } from "@/lib/utils";
import type { MoneyTerm } from "@/server/dues";
import type {
  ProgressReport,
  ProgressReportRequirement,
  ProgressReportRow,
} from "@/server/progress";
import { PeriodTitle } from "../../money/period";
import { TablePanel } from "../../members/manage/table-panel";
import { amountFigure } from "../../requirements/figures";
import { copy, download } from "./actions";

// Member progress: every member who owes a requirement this term against
// every requirement, in words ("9h of 15h", "Behind"). Search and two filters
// narrow it, and the file and the copy buttons hold what they leave.

type SortId = "member" | "behind" | "owes" | "type" | `requirement:${string}`;

const SHOWS: { value: ProgressShow; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "behind", label: "Behind on something" },
  { value: "on-pace", label: "On pace" },
  { value: "met", label: "Met everything" },
];

/** How much of a requirement is done, for sorting; a requirement they don't owe goes last. */
const done = (m: ProgressReportRow, requirementId: string) => {
  const s = m.progress[requirementId];
  if (!s) return Number.POSITIVE_INFINITY;
  return s.target ? s.term / s.target : s.target === 0 ? 1 : s.term;
};

/** "1,912h", "312": a column's total. */
function totalFigure(kind: ProgressReportRequirement["kind"], n: number) {
  return kind === "hours"
    ? formatDuration(n).replace(/^\d+/, (hours) =>
        Number(hours).toLocaleString("en-US"),
      )
    : n.toLocaleString("en-US");
}

/**
 * A percentage requirement's chapter figure: how much of the events done so
 * far the members went to, on average ("71%"); a muted "–" before any event
 * is done.
 */
function averageAttendance(rows: ProgressReportRow[], requirementId: string) {
  const rates = rows.flatMap((m) => {
    const s = m.progress[requirementId];
    return s?.attendance && s.attendance.done > 0
      ? [s.term / s.attendance.done]
      : [];
  });
  if (rates.length === 0) return <span className="text-fg-muted">–</span>;
  const mean = rates.reduce((n, rate) => n + rate, 0) / rates.length;
  return `${Math.round(mean * 100)}%`;
}

const sorted = <T,>(rows: T[], by: (a: T, b: T) => number, up: boolean) =>
  [...rows].sort((a, b) => (up ? by(a, b) : -by(a, b)));

export function ProgressView({
  report,
  terms,
  term,
  types,
  copyable,
  canDownload,
  tabs,
  onBehind,
}: {
  /** Opened from Who's behind, so Show starts on "Behind on something". */
  onBehind: boolean;
  /** Reports' tabs, under the header. */
  tabs: ReactNode;
  report: ProgressReport;
  terms: MoneyTerm[];
  term: MoneyTerm;
  types: { id: string; name: string }[];
  /** The contact fields the viewer may see, one Copy button each. */
  copyable: ("email" | "phone")[];
  /** Holds "Download CSVs" as well as "View reports": otherwise no button. */
  canDownload: boolean;
}) {
  const { requirements, members } = report;
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<ProgressShow>(
    onBehind ? "behind" : "everyone",
  );
  const [type, setType] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [sort, setSort] = useState<{ id: SortId; up: boolean }>({
    id: "behind",
    up: false,
  });

  // Kept in the address, so the page doesn't start over in another term.
  const toTerm = (t: MoneyTerm) =>
    `/reports/progress?term=${t.slug}${onBehind ? "&show=behind" : ""}`;

  const filters: ProgressFilters = {
    search,
    show,
    accountTypeId: type || undefined,
  };
  const matching = filterProgress(members, filters);
  const shown = sorted(
    matching,
    (a, b) => {
      switch (sort.id) {
        case "member":
          return a.name.localeCompare(b.name);
        case "behind":
          return a.behindOn - b.behindOn;
        case "owes":
          return (a.owedCents ?? 0) - (b.owedCents ?? 0);
        case "type":
          return (a.accountType ?? "").localeCompare(b.accountType ?? "");
        default: {
          const id = sort.id.slice("requirement:".length);
          return done(a, id) - done(b, id);
        }
      }
    },
    sort.up,
  );
  const withOwes = members.some((m) => m.owedCents !== undefined);
  const count = (s: ProgressShow) =>
    filterProgress(members, { show: s }).length;
  const behind = count("behind");
  const metEverything = count("met");
  const noun = (n: number) => (n === 1 ? "member" : "members");
  const filtered = Boolean(search.trim() || show !== "everyone" || type);
  const clear = () => {
    setSearch("");
    setShow("everyone");
    setType("");
  };

  const showOptions = SHOWS.map((s) => ({
    value: s.value,
    label: `${s.label} (${count(s.value).toLocaleString("en-US")})`,
  }));
  const typeOptions = [
    { value: "all", label: "All account types" },
    ...types.map((t) => ({ value: t.id, label: t.name })),
  ];
  const chips = [
    show !== "everyone" && {
      name: "Show",
      value: SHOWS.find((s) => s.value === show)!.label,
      off: () => setShow("everyone"),
    },
    type && {
      name: "Account type",
      value: types.find((t) => t.id === type)?.name ?? "",
      off: () => setType(""),
    },
  ].filter((c) => !!c);

  const contactButtons = shown.length > 0 && copyable.length > 0 && (
    <CopyContactButtons
      fields={copyable}
      copy={(field) => copy(term.id, field, filters)}
    />
  );

  const header = (id: SortId, label: string, className?: string) => {
    const on = sort.id === id;
    const Icon = !on ? ArrowUpDown : sort.up ? ArrowUp : ArrowDown;
    return (
      <th
        key={id}
        scope="col"
        aria-sort={on ? (sort.up ? "ascending" : "descending") : undefined}
        className={cn("h-9 px-3 font-semibold lg:px-4", className)}
      >
        <button
          type="button"
          onClick={() => setSort({ id, up: on ? !sort.up : true })}
          className={cn(
            "relative flex items-center gap-1 whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
            className?.includes("text-right") && "ml-auto",
            on && "text-fg-default",
          )}
        >
          {label}
          <Icon aria-hidden className="size-3" />
        </button>
      </th>
    );
  };

  const cell = (r: ProgressReportRequirement, m: ProgressReportRow) => {
    const s = m.progress[r.requirementId];
    if (!s) {
      return (
        <td
          key={r.requirementId}
          // Positioned so the screen-reader text stays inside the scrolling table.
          className="relative px-3 py-2 text-fg-muted lg:px-4"
          title={`Doesn't owe ${r.name}`}
        >
          <span aria-hidden>–</span>
          <span className="sr-only">Doesn&apos;t owe {r.name}</span>
        </td>
      );
    }
    const fig = (n: number) => amountFigure(r.kind, n);
    return (
      <td
        key={r.requirementId}
        className="px-3 py-2 whitespace-nowrap tabular-nums lg:px-4"
      >
        {s.target === null ? (
          fig(s.term)
        ) : (
          <>
            {s.attendance
              ? attendedWords(s)
              : `${fig(s.term)} of ${fig(s.target)}`}
            <span
              className={cn(
                "flex items-center gap-1",
                TYPE.small,
                (s.status === "behind" || s.status === "cant-meet") &&
                  "font-semibold text-danger-fg",
                s.status === "on-pace" && "text-fg-muted",
                s.status === "met" && "text-done-fg",
              )}
            >
              {s.status === "met" && <Check aria-hidden className="size-3" />}
              {s.status === "behind"
                ? "Behind"
                : s.status === "cant-meet"
                  ? "Can't meet"
                  : s.status === "on-pace"
                    ? "On pace"
                    : "Met"}
            </span>
          </>
        )}
      </td>
    );
  };

  if (requirements.length === 0) {
    return (
      <Page
        title="Reports"
        width="full"
        period={<PeriodTitle terms={terms} term={term} href={toTerm} />}
      >
        {tabs}
        <section className="rounded-md border border-border-default px-4 py-6 text-center">
          <h2 className={TYPE.sectionTitle}>No requirements yet</h2>
          <p className="text-fg-muted">
            Each member&rsquo;s progress shows here once requirements are set.
          </p>
        </section>
      </Page>
    );
  }

  return (
    <Page
      title="Reports"
      width="full"
      period={<PeriodTitle terms={terms} term={term} href={toTerm} />}
      actions={
        canDownload && (
          <DownloadCsvButton download={() => download(term.id, filters)} />
        )
      }
    >
      {tabs}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block min-w-48 flex-1 md:max-w-[320px]">
          <span className="sr-only">Search members</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search members"
            className={cn(fieldClass(), "pl-9")}
          />
        </label>
        <div className="flex gap-2 max-md:hidden">
          <Select
            aria-label="Show"
            value={show}
            onChange={(v) => setShow(v as ProgressShow)}
            options={showOptions}
            className="md:w-56"
          />
          <Select
            aria-label="Account type"
            value={type || "all"}
            onChange={(v) => setType(v === "all" ? "" : v)}
            options={typeOptions}
            className="md:w-48"
          />
        </div>
        <div className="md:hidden">
          <TablePanel
            wide={false}
            title="Filter"
            open={filtering}
            onOpenChange={setFiltering}
            footer={
              <Button onClick={() => setFiltering(false)}>
                Show {matching.length.toLocaleString("en-US")}{" "}
                {noun(matching.length)}
              </Button>
            }
            button={
              <Button>
                <SlidersHorizontal aria-hidden />
                Filter
                {chips.length > 0 && <span>{chips.length}</span>}
              </Button>
            }
          >
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className={cn("font-semibold", TYPE.small)}>Show</span>
                <Select
                  aria-label="Show"
                  value={show}
                  onChange={(v) => setShow(v as ProgressShow)}
                  options={showOptions}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className={cn("font-semibold", TYPE.small)}>
                  Account type
                </span>
                <Select
                  aria-label="Account type"
                  value={type || "all"}
                  onChange={(v) => setType(v === "all" ? "" : v)}
                  options={typeOptions}
                />
              </label>
            </div>
          </TablePanel>
        </div>
      </div>
      {chips.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 md:hidden">
          {chips.map((c) => (
            <button
              key={c.name}
              type="button"
              aria-label={`${c.name} ${c.value}, remove`}
              onClick={c.off}
              className={cn(
                "relative flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2.5 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5",
                TYPE.small,
              )}
            >
              <span className="text-fg-muted">{c.name}</span>{" "}
              <span className="font-semibold">{c.value}</span>
              <X aria-hidden className="size-3" />
            </button>
          ))}
        </div>
      )}
      <p className={cn("mt-3 text-fg-muted", TYPE.small)}>
        {members.length.toLocaleString("en-US")} {noun(members.length)} ·{" "}
        <span className={cn(behind > 0 && "font-semibold text-danger-fg")}>
          {behind.toLocaleString("en-US")} behind on something
        </span>{" "}
        · {metEverything.toLocaleString("en-US")} met everything
      </p>

      <section
        aria-labelledby="progress-box"
        className="mt-3 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2
            id="progress-box"
            className={cn(TYPE.sectionTitle, "tabular-nums")}
          >
            {shown.length.toLocaleString("en-US")} {noun(shown.length)}
          </h2>
          <span className="ml-auto max-md:hidden">{contactButtons}</span>
        </div>
        {contactButtons && (
          <div className="border-b border-border-muted px-4 py-2 md:hidden">
            {contactButtons}
          </div>
        )}
        {shown.length === 0 ? (
          <p className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
            {filtered ? (
              <>
                Nothing matches these filters.
                <button type="button" onClick={clear} className="text-link">
                  Clear filters
                </button>
              </>
            ) : (
              // Placeholder copy, not yet worded by the designer.
              "Nobody owes a requirement this term."
            )}
          </p>
        ) : (
          <div
            role="region"
            aria-label="Member progress"
            tabIndex={0}
            className="overflow-x-auto"
          >
            <table className="w-full border-collapse text-left">
              <thead className="bg-canvas-subtle">
                <tr
                  className={cn(
                    "border-b border-border-default text-fg-muted",
                    TYPE.label,
                  )}
                >
                  {header(
                    "member",
                    "Member",
                    "sticky left-0 z-10 bg-canvas-subtle px-4",
                  )}
                  {header("behind", "Behind on", "text-right")}
                  {requirements.map((r) =>
                    header(`requirement:${r.requirementId}`, r.name),
                  )}
                  {withOwes && header("owes", "Owes", "text-right")}
                  {header("type", "Account type", "max-lg:hidden")}
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => (
                  <tr
                    key={m.memberId}
                    className="h-11 border-b border-border-muted"
                  >
                    <td className="sticky left-0 z-10 bg-canvas px-4 py-2">
                      <span className="flex items-center gap-2 max-md:w-32">
                        <MemberAvatar initials={m.initials} size={24} />
                        <span className="min-w-0">
                          <Link
                            href={`/members/${m.memberId}`}
                            prefetch={false}
                            className="font-semibold text-link hover:underline"
                          >
                            {m.name}
                          </Link>
                          <span
                            className={cn(
                              "block text-fg-muted lg:hidden",
                              TYPE.small,
                            )}
                          >
                            {m.accountType}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums lg:px-4">
                      {m.behindOn > 0 ? (
                        <span className="font-semibold text-danger-fg">
                          {m.behindOn}
                        </span>
                      ) : (
                        <span className="text-fg-muted">–</span>
                      )}
                    </td>
                    {requirements.map((r) => cell(r, m))}
                    {withOwes && (
                      <td className="px-3 py-2 text-right tabular-nums lg:px-4">
                        {money(m.owedCents ?? 0)}
                      </td>
                    )}
                    <td className="px-3 py-2 whitespace-nowrap max-lg:hidden lg:px-4">
                      {m.accountType}
                    </td>
                  </tr>
                ))}
                <tr className="h-11 bg-canvas-subtle font-semibold tabular-nums">
                  <td className="sticky left-0 z-10 bg-canvas-subtle px-4 py-2">
                    Chapter
                  </td>
                  <td />
                  {requirements.map((r) => (
                    <td
                      key={r.requirementId}
                      className="px-3 py-2 whitespace-nowrap lg:px-4"
                    >
                      {r.kind === "percentage"
                        ? averageAttendance(shown, r.requirementId)
                        : totalFigure(
                            r.kind,
                            shown.reduce(
                              (n, m) =>
                                n + (m.progress[r.requirementId]?.term ?? 0),
                              0,
                            ),
                          )}
                    </td>
                  ))}
                  {withOwes && (
                    <td className="px-3 py-2 text-right lg:px-4">
                      {money(shown.reduce((n, m) => n + (m.owedCents ?? 0), 0))}
                    </td>
                  )}
                  <td className="max-lg:hidden" />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Page>
  );
}
