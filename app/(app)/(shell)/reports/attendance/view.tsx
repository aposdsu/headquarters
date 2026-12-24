"use client";

import { CalendarCheck, SlidersHorizontal, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { Button, buttonClass } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import type { AttendanceReport } from "@/lib/attendance";
import { shortDate, termRange } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import { TablePanel } from "../../members/manage/table-panel";
import { download } from "./actions";
import { AttendanceSkeleton } from "./skeleton";
import { AttendanceTable, type AttendanceSort } from "./table";

export type Filters = {
  from: string;
  to: string;
  /** The requirement's name in the address, or "" for all of them. */
  requirement: string;
};

export type RequirementChoice = { id: string; slug: string; name: string };

const ALL = "all";

/** "Jan 19 to May 14, 2027", with both years when they differ. */
const rangeWords = (from: string, to: string) =>
  from.slice(0, 4) === to.slice(0, 4)
    ? `${shortDate(from).replace(/, \d{4}$/, "")} to ${shortDate(to)}`
    : `${shortDate(from)} to ${shortDate(to)}`;

export function AttendanceView({
  report,
  filters,
  start,
  requirements,
  today,
  canDownload,
  sortedBy,
  failed,
}: {
  report: AttendanceReport;
  filters: Filters;
  /** This term's dates, which the filters start from. */
  start: { from: string; to: string };
  requirements: RequirementChoice[];
  today: string;
  canDownload: boolean;
  sortedBy: AttendanceSort;
  /** The report couldn't be read: the filters stay, over what went wrong. */
  failed: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const [loading, startLoading] = useTransition();
  const [filtering, setFiltering] = useState(false);
  const [sort, setSort] = useState(sortedBy);
  // What the fields say: it runs ahead of the table while the page loads, and
  // stays there when the dates are the wrong way round.
  const [fields, setFields] = useState(filters);
  const [applied, setApplied] = useState(filters);
  if (
    applied.from !== filters.from ||
    applied.to !== filters.to ||
    applied.requirement !== filters.requirement
  ) {
    setApplied(filters);
    setFields(filters);
  }
  const backwards = fields.to < fields.from;

  const address = (f: Filters, by: AttendanceSort) => {
    const query = new URLSearchParams();
    if (f.from !== start.from) query.set("from", f.from);
    if (f.to !== start.to) query.set("to", f.to);
    if (f.requirement) query.set("requirement", f.requirement);
    if (by !== "member") query.set("sort", by);
    return query.size ? `${path}?${query}` : path;
  };
  const change = (patch: Partial<Filters>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    if (next.to < next.from) return;
    startLoading(() => router.replace(address(next, sort), { scroll: false }));
  };
  const sortBy = (by: AttendanceSort) => {
    setSort(by);
    window.history.replaceState(null, "", address(filters, by));
  };
  const clear = () => change({ ...start, requirement: "" });

  const chosen = requirements.find((r) => r.slug === filters.requirement);
  const datesChanged = filters.from !== start.from || filters.to !== start.to;
  const changed = Number(datesChanged) + Number(Boolean(chosen));
  const eventCount = `${report.events.length.toLocaleString("en-US")} ${
    report.events.length === 1 ? "event" : "events"
  }`;
  const chips = [
    datesChanged && {
      name: "Dates",
      value: termRange(filters.from, filters.to),
      off: () => change(start),
    },
    chosen && {
      name: "Requirement",
      value: chosen.name,
      off: () => change({ requirement: "" }),
    },
  ].filter((c) => !!c);

  const dates = (
    <>
      {(["from", "to"] as const).map((key) => (
        <div key={key} className="flex flex-col gap-1">
          <span aria-hidden className="font-semibold">
            {key === "from" ? "From" : "To"}
          </span>
          <DatePicker
            label={key === "from" ? "From" : "To"}
            value={fields[key]}
            today={today}
            // Choosing the chosen day again empties the picker: back to the term.
            onChange={(day) => change({ [key]: day || start[key] })}
            className={cn(
              "md:w-auto md:min-w-35 lg:min-w-40",
              key === "to" && backwards && "border-danger-fg",
            )}
          />
        </div>
      ))}
    </>
  );
  const wrongWay = backwards && (
    <p role="alert" className={cn("text-danger-fg", TYPE.small)}>
      Choose a To date on or after the From date.
    </p>
  );
  const options = [
    { value: ALL, label: "All requirements" },
    ...requirements.map((r) => ({ value: r.slug, label: r.name })),
  ];
  const pick = (value: string) =>
    change({ requirement: value === ALL ? "" : value });

  return (
    <Page
      title="Attendance across events"
      width="full"
      actions={
        canDownload &&
        !loading &&
        report.events.length > 0 && (
          <DownloadCsvButton
            download={() =>
              download({
                from: filters.from,
                to: filters.to,
                requirementId: chosen?.id,
              })
            }
          />
        )
      }
    >
      <div className="flex flex-wrap items-end gap-2 max-md:hidden">
        {dates}
        <div className="flex flex-col gap-1">
          <span aria-hidden className="font-semibold">
            Requirement
          </span>
          <Select
            aria-label="Requirement"
            value={fields.requirement || ALL}
            onChange={pick}
            options={options}
            className="w-50"
          />
        </div>
        {/* The phone's sheet says it itself, so it's only ever on screen once. */}
        {wrongWay && !filtering && <div className="basis-full">{wrongWay}</div>}
      </div>
      <div className="md:hidden [&_button]:w-full">
        <TablePanel
          wide={false}
          title="Filter attendance"
          open={filtering}
          onOpenChange={setFiltering}
          footer={
            <>
              <Button onClick={clear}>Clear all</Button>
              <Button
                variant="primary"
                busy={loading}
                onClick={() => setFiltering(false)}
              >
                Show {eventCount}
              </Button>
            </>
          }
          button={
            <Button>
              <SlidersHorizontal aria-hidden />
              Filter
              {changed > 0 && <span>{changed}</span>}
            </Button>
          }
        >
          <div className="flex flex-col gap-3">
            {dates}
            {wrongWay}
            <label className="flex flex-col gap-1">
              <span className="font-semibold">Requirement</span>
              {/* A native field in the sheet: its list opens in place. */}
              <select
                value={fields.requirement || ALL}
                onChange={(e) => pick(e.target.value)}
                className={fieldClass()}
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </TablePanel>
      </div>
      {chips.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 md:hidden">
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
          <button
            type="button"
            onClick={clear}
            className={cn("text-link", TYPE.small)}
          >
            Clear filters
          </button>
        </div>
      )}

      {failed && !loading ? (
        <div className="mt-4">
          <Flash
            variant="danger"
            action={
              <button
                type="button"
                onClick={() => startLoading(() => router.refresh())}
                className={buttonClass()}
              >
                Try again
              </button>
            }
          >
            HQ couldn&rsquo;t load this page. Check your connection and try
            again.
          </Flash>
        </div>
      ) : (
        <section
          aria-labelledby="attendance-box"
          aria-busy={loading}
          className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
            <h2
              id="attendance-box"
              className={cn(TYPE.sectionTitle, "tabular-nums")}
            >
              {report.rows.length.toLocaleString("en-US")}{" "}
              {report.rows.length === 1 ? "member" : "members"}
            </h2>
            <span
              className={cn("ml-auto text-fg-muted tabular-nums", TYPE.small)}
            >
              {eventCount}
            </span>
          </div>
          {loading ? (
            <AttendanceSkeleton />
          ) : report.events.length > 0 ? (
            <AttendanceTable
              report={report}
              caption={`Attendance across events, ${rangeWords(filters.from, filters.to)}, ${chosen?.name ?? "all requirements"}`}
              today={today}
              sort={sort}
              onSort={sortBy}
            />
          ) : changed > 0 ? (
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
              Nothing matches these filters.
              <Button onClick={clear}>Clear filters</Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <CalendarCheck aria-hidden className="size-6 text-fg-muted" />
              <p className="font-semibold">No closed events this term</p>
              <p className="max-w-sm text-fg-muted">
                Events show here once they&rsquo;re closed. Change the dates to
                see earlier terms.
              </p>
            </div>
          )}
        </section>
      )}
    </Page>
  );
}
