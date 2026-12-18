"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { formatDuration } from "@/lib/duration";
import { money } from "@/lib/money";
import {
  cellOf,
  type ReportColumn,
  type ReportRow,
  type Sort,
} from "@/lib/report-builder";
import { cn } from "@/lib/utils";

const PAGE = 50;

/** A number column's total, written as its cells are. */
function total(key: string, rows: ReportRow[]) {
  const sum = rows.reduce((n, r) => n + Number(cellOf(r, key).sort ?? 0), 0);
  if (key === "hours") return formatDuration(sum);
  if (["owes", "dues", "fees"].includes(key)) return money(sum);
  return sum.toLocaleString("en-US");
}

export function ReportTable({
  caption,
  columns,
  rows,
  sort,
  onSort,
  wide,
}: {
  caption: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  sort: Sort | null;
  onSort: (sort: Sort) => void;
  wide: boolean;
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  // Desktop turns pages; phones add to the list.
  const shown = wide
    ? rows.slice(at * PAGE, (at + 1) * PAGE)
    : rows.slice(0, (page + 1) * PAGE);
  const totals = columns.some((c) => c.type === "number");
  return (
    <>
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        className="overflow-x-auto"
      >
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-canvas-subtle">
            <tr
              className={cn(
                "border-b border-border-default text-fg-muted",
                TYPE.label,
              )}
            >
              {columns.map((c) => {
                const on = sort?.key === c.key;
                const Icon = !on ? ArrowUpDown : sort.up ? ArrowUp : ArrowDown;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={
                      on ? (sort.up ? "ascending" : "descending") : undefined
                    }
                    className={cn(
                      "h-9 px-4 font-semibold",
                      c.type === "number" && "text-right",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onSort({ key: c.key, up: on ? !sort.up : true })
                      }
                      className={cn(
                        "relative flex items-center gap-1 whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
                        c.type === "number" && "ml-auto",
                        on && "text-fg-default",
                      )}
                    >
                      {c.label}
                      <Icon aria-hidden className="size-3" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} className="h-11 border-b border-border-muted">
                {columns.map((c) => {
                  const cell = cellOf(row, c.key);
                  return (
                    <td
                      key={c.key}
                      className={cn(
                        "px-4 py-2",
                        c.type !== "text" && "whitespace-nowrap tabular-nums",
                        c.type === "number" && "text-right",
                      )}
                    >
                      {cell.href ? (
                        <Link
                          href={cell.href}
                          prefetch={false}
                          className="font-semibold text-link hover:underline"
                        >
                          {cell.text}
                        </Link>
                      ) : (
                        cell.text || <span className="text-fg-muted">–</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {totals && (
              <tr className="h-11 bg-canvas-subtle font-semibold tabular-nums">
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={cn(
                      "px-4 py-2 whitespace-nowrap",
                      c.type === "number" && "text-right",
                    )}
                  >
                    {c.type === "number"
                      ? total(c.key, rows)
                      : i === 0 && "Total"}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {wide && pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-border-muted px-4 py-2">
          <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
            {at * PAGE + 1}–{at * PAGE + shown.length} of{" "}
            {rows.length.toLocaleString("en-US")}
          </span>
          <Button disabled={at === 0} onClick={() => setPage(at - 1)}>
            Previous
          </Button>
          <Button disabled={at === pages - 1} onClick={() => setPage(at + 1)}>
            Next
          </Button>
        </div>
      )}
      {!wide && shown.length < rows.length && (
        <button
          type="button"
          onClick={() => setPage(page + 1)}
          className="min-h-11 w-full border-t border-border-muted text-link"
        >
          Show more
        </button>
      )}
    </>
  );
}
