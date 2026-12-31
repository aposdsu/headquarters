"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// A log's table: one line an entry and one kind of data a column, so a column
// can be scanned, sorted and compared. Pressing a row opens it. The caller
// gives the columns, so every log in HQ shares it.

export type SortDirection = "asc" | "desc";
export type RowHeight = "compact" | "comfortable";

export type LogColumn<R> = {
  id: string;
  label: string;
  /** Whether pressing its header sorts by it. */
  sorts?: boolean;
  /** The cell's words: one line, cut short with "…" and whole on hover. */
  text: (row: R) => string;
  /** What the cell shows in place of its words, such as a label; `text` still names it for hover. */
  render?: (row: R) => ReactNode;
  muted?: boolean;
  /** Tabular figures, for times and numbers. */
  tabular?: boolean;
  /** For both its header and its cells, such as to leave it out at some widths. */
  className?: string;
};

export type LogGroup = { key: string; label: string; count: number };

export function LogTable<R>({
  label,
  columns,
  rows,
  rowKey,
  sort,
  onSort,
  rowHeight,
  groups,
  groupOf,
  openKey,
  onOpen,
}: {
  /** The table's name, for the region that scrolls it sideways. */
  label: string;
  columns: readonly LogColumn<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  sort: { by: string; dir: SortDirection };
  onSort: (column: string) => void;
  /** Compact is for desktop: tablets keep rows for a finger. */
  rowHeight: RowHeight;
  /** With a grouping: each group, with how many entries it has. */
  groups?: readonly LogGroup[];
  groupOf?: (row: R) => string;
  openKey: string | null;
  onOpen: (row: R) => void;
}) {
  const compact = rowHeight === "compact";
  const cell = compact
    ? "h-11 px-4 py-2 lg:h-8 lg:px-3 lg:py-0"
    : "h-11 px-4 py-2";
  const head = compact ? "h-9 px-4 lg:h-8 lg:px-3" : "h-9 px-4";
  const byGroup = groups?.length && groupOf ? groupOf : null;

  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded-md border border-border-default bg-canvas"
    >
      <table className={cn("w-full text-left", TYPE.body)}>
        <thead
          className={cn(
            "sticky top-0 z-10 bg-canvas-subtle text-fg-muted",
            TYPE.label,
          )}
        >
          <tr>
            {columns.map((c) => {
              const on = c.sorts && sort.by === c.id;
              return (
                <th
                  key={c.id}
                  scope="col"
                  aria-sort={
                    on
                      ? sort.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                  className={cn(
                    head,
                    "font-semibold whitespace-nowrap",
                    c.className,
                  )}
                >
                  {c.sorts ? (
                    <button
                      type="button"
                      onClick={() => onSort(c.id)}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1 font-semibold hover:text-fg-default lg:min-h-0",
                        on && "text-fg-default",
                      )}
                    >
                      {c.label}
                      {on ? (
                        sort.dir === "asc" ? (
                          <ArrowUp aria-hidden className="size-3" />
                        ) : (
                          <ArrowDown aria-hidden className="size-3" />
                        )
                      ) : (
                        <ArrowUpDown aria-hidden className="size-3" />
                      )}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const key = rowKey(row);
            const group = byGroup?.(row);
            const heading =
              byGroup && (i === 0 || byGroup(rows[i - 1]!) !== group)
                ? groups!.find((g) => g.key === group)
                : undefined;
            return (
              <Fragment key={key}>
                {heading && (
                  <tr className="border-y border-border-default bg-canvas-subtle">
                    <th
                      scope="rowgroup"
                      colSpan={columns.length}
                      className={cn(
                        "h-8 px-4 text-left font-semibold whitespace-nowrap text-fg-default lg:px-3",
                        TYPE.label,
                      )}
                    >
                      {heading.label}{" "}
                      <span className="ml-1">
                        <Counter>{heading.count}</Counter>
                      </span>
                    </th>
                  </tr>
                )}
                <tr
                  // The row is the way in from the keyboard too.
                  tabIndex={0}
                  onClick={() => onOpen(row)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpen(row);
                    }
                  }}
                  aria-current={openKey === key || undefined}
                  className={cn(
                    "cursor-pointer border-t border-border-muted focus-inside hover:bg-control-hover",
                    openKey === key && "bg-control-hover",
                  )}
                >
                  {columns.map((c) => {
                    const words = c.text(row);
                    return (
                      <td
                        key={c.id}
                        title={words || undefined}
                        className={cn(
                          cell,
                          "max-w-80 truncate whitespace-nowrap",
                          c.muted && "text-fg-muted",
                          c.tabular && "tabular-nums",
                          c.className,
                        )}
                      >
                        {c.render ? c.render(row) : words}
                      </td>
                    );
                  })}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
