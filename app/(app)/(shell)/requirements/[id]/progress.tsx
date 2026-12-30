"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { attendedWords } from "@/lib/attended-words";
import { inPace, isBehind, type Pace } from "@/lib/progress-status";
import { cn } from "@/lib/utils";
import type { ProgressMember } from "@/server/progress-table";
import type { RequirementTotals } from "@/server/progress";
import type { Kind } from "@/server/requirements";
import { TotalsBox, TotalsGrid } from "../../money/totals";
import { TablePanel } from "../../members/manage/table-panel";
import { downloadProgress } from "../actions";
import { amountFigure } from "../figures";
import { neededWords, ProgressLabel } from "../progress-rows";

// The Progress tab: everyone's progress on one requirement this term, for
// officers. Search and two filters (pace, account type) narrow it; Member,
// Progress and Status sort it, starting on least done first.

type SortId = "member" | "progress" | "status";
const PACES: { value: Pace | "all"; label: string }[] = [
  { value: "all", label: "Everyone" },
  { value: "behind", label: "Behind" },
  { value: "on-pace", label: "On pace" },
  { value: "met", label: "Met" },
  { value: "cant-meet", label: "Can't meet" },
  { value: "not-started", label: "Not started" },
];

const done = (m: ProgressMember) => {
  // A percentage asked of no events yet is all still to do.
  if (m.attendance && m.attendance.total === 0 && m.status !== "met") return 0;
  return m.target ? m.term / m.target : m.target === 0 ? 1 : m.term;
};

export function ProgressTable({
  requirement: r,
  members,
  types,
  linked,
  termId,
  termName,
  totals,
  canDownload,
}: {
  requirement: { id: string; name: string; kind: Kind };
  members: ProgressMember[];
  types: { id: string; name: string }[];
  termId: string;
  termName: string;
  totals: RequirementTotals;
  /** Download CSV is only drawn for someone who may. */
  canDownload: boolean;
  /** Each name opens the member's page for this requirement. */
  linked: boolean;
}) {
  const [search, setSearch] = useState("");
  const [pace, setPace] = useState<Pace>("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState<{ id: SortId; up: boolean }>({
    id: "progress",
    up: true,
  });
  const [filtering, setFiltering] = useState(false);
  const fig = (n: number) => amountFigure(r.kind, n);

  if (members.length === 0) {
    return (
      <p className="rounded-md border border-border-default px-4 py-6 text-center text-fg-muted">
        No one owes {r.name} this term.
      </p>
    );
  }

  const needle = search.trim().toLocaleLowerCase();
  const shown = members
    .filter(
      (m) =>
        (!needle || m.name.toLocaleLowerCase().includes(needle)) &&
        inPace(m.status, pace) &&
        (!type || m.accountTypeId === type),
    )
    .sort((a, b) => {
      const by =
        sort.id === "member"
          ? a.name.localeCompare(b.name)
          : sort.id === "status"
            ? a.accountType.localeCompare(b.accountType)
            : done(a) - done(b);
      return sort.up ? by : -by;
    });

  const clear = () => {
    setPace("");
    setType("");
  };
  const typeOptions = [
    { value: "all", label: "Everyone" },
    ...types.map((t) => ({ value: t.id, label: t.name })),
  ];
  const selects = (
    <>
      <Select
        aria-label="Pace"
        value={pace || "all"}
        onChange={(v) => setPace(v === "all" ? "" : (v as Pace))}
        options={PACES}
        className="md:w-40"
      />
      <Select
        aria-label="Account type"
        value={type || "all"}
        onChange={(v) => setType(v === "all" ? "" : v)}
        options={typeOptions}
        className="md:w-40"
      />
    </>
  );
  const chips = [
    pace && {
      name: "Pace",
      value: PACES.find((p) => p.value === pace)!.label,
      off: () => setPace(""),
    },
    type && {
      name: "Account type",
      value: types.find((t) => t.id === type)?.name ?? "",
      off: () => setType(""),
    },
  ].filter((c) => !!c);

  const header = (id: SortId, label: string, className?: string) => {
    const on = sort.id === id;
    const Icon = !on ? ArrowUpDown : sort.up ? ArrowUp : ArrowDown;
    return (
      <th
        scope="col"
        aria-sort={on ? (sort.up ? "ascending" : "descending") : undefined}
        className={cn("h-9 px-3 font-semibold lg:px-4", className)}
      >
        <button
          type="button"
          onClick={() => setSort({ id, up: on ? !sort.up : true })}
          className={cn(
            "relative flex items-center gap-1 whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
            on && "text-fg-default",
          )}
        >
          {label}
          <Icon aria-hidden className="size-3" />
        </button>
      </th>
    );
  };
  const plain = (label: string, className?: string) => (
    <th
      scope="col"
      className={cn(
        "h-9 px-3 font-semibold whitespace-nowrap lg:px-4",
        className,
      )}
    >
      {label}
    </th>
  );

  const behindRow = totals.cantMeet
    ? `${totals.behind}, ${totals.cantMeet} can't meet`
    : String(totals.behind);
  const box = (
    <TotalsBox
      id="requirement-totals"
      title={termName}
      rows={[
        { name: "Members", figure: String(totals.members) },
        {
          name: "Behind",
          figure: behindRow,
          danger: totals.behind > 0,
        },
        { name: "On pace", figure: String(totals.onPace) },
        { name: "Met", figure: String(totals.met) },
        totals.eventsSoFar
          ? {
              name: "Events so far",
              figure:
                totals.eventsSoFar.total === 0
                  ? "None yet"
                  : `${totals.eventsSoFar.done} of ${totals.eventsSoFar.total}`,
            }
          : {
              name: "Credit this week",
              figure: amountFigure(r.kind, totals.creditThisWeek),
            },
      ]}
    >
      {canDownload && (
        <div className="border-t border-border-muted p-4">
          <DownloadCsvButton
            label="Download CSV"
            className="w-full"
            download={() =>
              downloadProgress({
                requirementId: r.id,
                termId,
                search,
                pace,
                accountTypeId: type || undefined,
              })
            }
          />
        </div>
      )}
    </TotalsBox>
  );

  return (
    <TotalsGrid hidden={false} boxes={box}>
      {(needle || pace || type) && (
        <p className={cn("mb-3 text-fg-muted", TYPE.small)}>
          {shown.length} of {members.length} members
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          label="Search members"
          className="max-w-160 min-w-[min(12rem,100%)] flex-1"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="flex flex-wrap gap-2 max-md:hidden">{selects}</div>
        <div className="md:hidden">
          <TablePanel
            wide={false}
            title="Filter"
            open={filtering}
            onOpenChange={setFiltering}
            button={
              <Button>
                <SlidersHorizontal aria-hidden />
                Filter
                {chips.length > 0 && <span>{chips.length}</span>}
              </Button>
            }
          >
            {/* Native selects in the panel: their lists open in place, not
                behind it. */}
            <div className="flex flex-col gap-3">
              {(
                [
                  [
                    "Pace",
                    pace || "all",
                    PACES,
                    (v: string) => setPace(v === "all" ? "" : (v as Pace)),
                  ],
                  [
                    "Account type",
                    type || "all",
                    typeOptions,
                    (v: string) => setType(v === "all" ? "" : v),
                  ],
                ] as const
              ).map(([label, value, options, set]) => (
                <label key={label} className="flex flex-col gap-1">
                  <span className={cn("font-semibold", TYPE.small)}>
                    {label}
                  </span>
                  <select
                    value={value}
                    onChange={(e) => set(e.target.value)}
                    className={fieldClass()}
                  >
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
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

      <section
        aria-label="Members"
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        {shown.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
            No results.
            <button
              type="button"
              onClick={() => {
                clear();
                setSearch("");
              }}
              className="text-link"
            >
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
                  {header(
                    "member",
                    "Member",
                    "sticky left-0 z-10 bg-canvas-subtle px-4",
                  )}
                  {header("status", "Status", "max-lg:hidden")}
                  {header("progress", "Progress")}
                  {plain("Pace", "md:hidden")}
                  {plain("Required")}
                  {plain(r.kind === "percentage" ? "Needed" : "Needed by now")}
                  {plain("Pace", "max-md:hidden")}
                  {plain("Status", "md:hidden")}
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => (
                  <tr
                    key={m.memberId}
                    className="border-b border-border-muted last:border-b-0"
                  >
                    <td className="sticky left-0 z-10 bg-canvas px-4 py-2">
                      <span className="flex items-center gap-2 max-md:w-32">
                        <MemberAvatar initials={m.initials} size={24} />
                        <span className="min-w-0">
                          {linked ? (
                            <Link
                              href={`/requirements/${r.id}/members/${m.memberId}`}
                              className="font-semibold text-link hover:underline"
                            >
                              {m.name}
                            </Link>
                          ) : (
                            <span className="font-semibold">{m.name}</span>
                          )}
                          <span
                            className={cn(
                              "block text-fg-muted max-md:hidden lg:hidden",
                              TYPE.small,
                            )}
                          >
                            {m.accountType}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap max-lg:hidden lg:px-4">
                      {m.accountType}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap lg:px-4">
                      <span className="flex items-center gap-2">
                        {m.target !== null && (
                          <span className="h-2 w-24 overflow-hidden rounded-full bg-progress-track max-lg:hidden">
                            <span
                              className={cn(
                                "block h-full rounded-full",
                                isBehind(m.status)
                                  ? "bg-progress-fill-danger"
                                  : "bg-progress-fill",
                              )}
                              style={{
                                width: `${Math.min(100, Math.round(done(m) * 100))}%`,
                              }}
                            />
                          </span>
                        )}
                        {m.attendance ? (
                          <span className="tabular-nums">
                            {attendedWords(m).replace(/ attended$/, "")}
                          </span>
                        ) : (
                          <span className="tabular-nums lg:w-14 lg:text-right">
                            {fig(m.term)}
                          </span>
                        )}
                      </span>
                      {m.waiting > 0 && (
                        <span className={cn("block text-fg-muted", TYPE.small)}>
                          {m.attendance ? m.waiting : fig(m.waiting)} waiting
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 md:hidden">
                      <ProgressLabel status={m.status} startsOn={m.startsOn} />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums lg:px-4">
                      {m.attendance
                        ? m.attendance.total === 0 || m.attendance.percent === 0
                          ? `${m.attendance.percent}%`
                          : `${m.attendance.percent}% (${m.target})`
                        : m.target === null
                          ? "–"
                          : fig(m.target)}
                      {m.adjusted && (
                        <span className={cn("block text-fg-muted", TYPE.small)}>
                          Adjusted
                        </span>
                      )}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2 whitespace-nowrap tabular-nums lg:px-4",
                        m.attendance &&
                          isBehind(m.status) &&
                          "font-semibold text-danger-fg",
                      )}
                    >
                      {m.attendance
                        ? m.status === "met" ||
                          m.status === "not-started" ||
                          m.attendance.total === 0
                          ? "–"
                          : neededWords(m)
                        : m.neededByNow === null || m.status === "met"
                          ? "–"
                          : fig(m.neededByNow)}
                    </td>
                    <td className="px-3 py-2 max-md:hidden lg:px-4">
                      <ProgressLabel status={m.status} startsOn={m.startsOn} />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap md:hidden">
                      {m.accountType}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </TotalsGrid>
  );
}
