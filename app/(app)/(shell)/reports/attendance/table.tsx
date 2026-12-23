"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { StatusLabel } from "@/components/ui/status-label";
import { Tooltip } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import {
  attendanceTotals,
  MARK_WORDS,
  outOf,
  type AttendanceMark,
  type AttendanceReport,
} from "@/lib/attendance";
import { shortDate } from "@/lib/term-dates";
import { DESKTOP } from "@/lib/use-media";
import { cn } from "@/lib/utils";

export type AttendanceSort = "member" | "attended";

/** "Mar 15", with the year when it isn't this one. */
const headerDate = (day: string, today: string) =>
  day.slice(0, 4) === today.slice(0, 4)
    ? shortDate(day).replace(/, \d{4}$/, "")
    : shortDate(day);

const STICKY = "sticky left-0 z-10 px-4 text-left";

/**
 * Every member against every event. It scrolls sideways under the member
 * column, with a fade at the right edge while there's more, and the column
 * headings stay at the top of the window while the page scrolls down.
 */
export function AttendanceTable({
  report,
  caption,
  today,
  sort,
  onSort,
}: {
  report: AttendanceReport;
  caption: string;
  today: string;
  sort: AttendanceSort;
  onSort: (sort: AttendanceSort) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  const [more, setMore] = useState(false);
  const totals = attendanceTotals(report);
  // Rows arrive by name; "attended" puts the most first and keeps that order
  // among equals.
  const rows =
    sort === "member"
      ? report.rows
      : [...report.rows].sort((a, b) => b.attended - a.attended);

  // The box scrolls sideways, so CSS can't pin its headings to the window:
  // they move down with the page instead, under the phone's app bar.
  useEffect(() => {
    const box = scroller.current;
    const headings = head.current;
    if (!box || !headings) return;
    const place = () => {
      // The app bar is 3.5rem tall, so it grows with the browser's text size.
      const rem = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      const bar = window.matchMedia(DESKTOP).matches ? 0 : 3.5 * rem;
      const { top, height } = box.getBoundingClientRect();
      const offset = Math.max(
        0,
        Math.min(bar - top, height - headings.offsetHeight * 2),
      );
      headings.style.transform = offset ? `translateY(${offset}px)` : "";
      setMore(box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(box);
    window.addEventListener("scroll", place, { passive: true });
    box.addEventListener("scroll", place, { passive: true });
    return () => {
      resized.disconnect();
      window.removeEventListener("scroll", place);
      box.removeEventListener("scroll", place);
    };
  }, [report]);

  const sortable = (
    id: AttendanceSort,
    label: string,
    className: string,
    up: boolean,
  ) => {
    const on = sort === id;
    const Icon = !on ? ArrowUpDown : up ? ArrowUp : ArrowDown;
    return (
      <th
        scope="col"
        aria-sort={on ? (up ? "ascending" : "descending") : undefined}
        className={cn("h-9 py-2 align-bottom font-semibold", className)}
      >
        <button
          type="button"
          onClick={() => onSort(id)}
          className={cn(
            "relative flex items-center gap-1 whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
            className.includes("text-right") && "ml-auto",
            on && "text-fg-default",
          )}
        >
          {label}
          <Icon aria-hidden className="size-3" />
        </button>
      </th>
    );
  };

  const cell = (mark: AttendanceMark | undefined) =>
    mark ? (
      <StatusLabel variant={mark === "attended" ? "done" : "default"}>
        {MARK_WORDS[mark]}
      </StatusLabel>
    ) : (
      <span className="sr-only">Not signed up</span>
    );

  return (
    <div className="relative">
      <div
        ref={scroller}
        role="region"
        aria-label="Attendance"
        tabIndex={0}
        className="overflow-x-auto"
      >
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <thead ref={head} className="relative z-20 bg-canvas-subtle">
            <tr
              className={cn(
                "border-b border-border-default text-fg-muted",
                TYPE.label,
              )}
            >
              {sortable(
                "member",
                "Member",
                cn(STICKY, "bg-canvas-subtle"),
                true,
              )}
              {sortable(
                "attended",
                "Attended",
                "px-3 text-right lg:px-4",
                false,
              )}
              {report.events.map((e) => (
                <th
                  key={e.id}
                  scope="col"
                  className="max-w-40 px-3 py-2 align-bottom font-semibold lg:px-4"
                >
                  <Tooltip label={e.title}>
                    <Link
                      href={`/events/${e.id}`}
                      prefetch={false}
                      className="line-clamp-2 text-link hover:underline"
                    >
                      {e.title}
                    </Link>
                  </Tooltip>
                  <span
                    className={cn(
                      "block font-normal whitespace-nowrap tabular-nums",
                      TYPE.small,
                    )}
                  >
                    {headerDate(e.day, today)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.memberId}
                className="h-11 border-b border-border-muted"
              >
                <th scope="row" className={cn(STICKY, "bg-canvas py-2")}>
                  <span className="flex items-center gap-2 max-md:w-32">
                    <span aria-hidden>
                      <MemberAvatar initials={row.initials} size={24} />
                    </span>
                    {row.hasProfile ? (
                      <Link
                        href={`/members/${row.memberId}`}
                        prefetch={false}
                        className="min-w-0 font-semibold text-link hover:underline"
                      >
                        {row.name}
                      </Link>
                    ) : (
                      <span className="min-w-0 font-semibold">{row.name}</span>
                    )}
                  </span>
                </th>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums lg:px-4">
                  {outOf(row.attended, row.expected)}
                </td>
                {report.events.map((e) => (
                  // Positioned so the screen-reader text stays inside the
                  // scrolling table.
                  <td key={e.id} className="relative px-3 py-2 lg:px-4">
                    {cell(row.marks[e.id])}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="h-11 bg-canvas-subtle font-semibold tabular-nums">
              <th scope="row" className={cn(STICKY, "bg-canvas-subtle py-2")}>
                Total
              </th>
              <td className="px-3 py-2 text-right whitespace-nowrap lg:px-4">
                {totals.all}
              </td>
              {report.events.map((e, i) => (
                <td key={e.id} className="px-3 py-2 whitespace-nowrap lg:px-4">
                  {totals.events[i]}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {more && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-canvas to-transparent"
        />
      )}
    </div>
  );
}
