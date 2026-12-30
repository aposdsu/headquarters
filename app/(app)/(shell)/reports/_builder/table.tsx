"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TableScroll } from "@/components/ui/table-scroll";
import { TextCell } from "@/components/ui/text-cell";
import { TYPE } from "@/components/ui/type";
import {
  cellOf,
  type ReportColumn,
  type ReportRow,
  type Sort,
} from "@/lib/report-builder";
import { written } from "@/lib/report-chart";
import { useHydrated } from "@/lib/use-media";
import { cn } from "@/lib/utils";

const PAGE = 50;

/** A number column's total, written as its cells are. */
const total = (key: string, rows: ReportRow[]) =>
  written(
    key,
    rows.reduce((n, r) => n + Number(cellOf(r, key).sort ?? 0), 0),
  );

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
  // Until the scripts run both widths' ways on are drawn, and the styles show
  // the one that fits.
  const hydrated = useHydrated();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  // Desktop turns pages; phones add to the list.
  const shown = wide
    ? rows.slice(at * PAGE, (at + 1) * PAGE)
    : rows.slice(0, (page + 1) * PAGE);
  const totals = columns.some((c) => c.type === "number");
  return (
    <>
      <TableScroll label={caption}>
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-canvas-subtle">
            <tr
              className={cn(
                "border-b border-border-default text-fg-muted",
                TYPE.label,
              )}
            >
              {columns.map((c, i) => {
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
                      i === 0 && "sticky left-0 z-10 bg-canvas-subtle",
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
                {columns.map((c, i) => {
                  const cell = cellOf(row, c.key);
                  const shown = cell.href ? (
                    <Link
                      href={cell.href}
                      prefetch={false}
                      className="font-semibold text-link hover:underline"
                    >
                      {cell.text}
                    </Link>
                  ) : (
                    !cell.text && <span className="text-fg-muted">–</span>
                  );
                  if (c.type === "text") {
                    return (
                      <TextCell
                        key={c.key}
                        text={cell.text}
                        sticky={i === 0}
                        className={cn(
                          i === 0 && "bg-canvas",
                          cell.href && "before:font-semibold",
                        )}
                      >
                        {shown || undefined}
                      </TextCell>
                    );
                  }
                  return (
                    <td
                      key={c.key}
                      className={cn(
                        "px-4 py-2 whitespace-nowrap tabular-nums",
                        c.type === "number" && "text-right",
                        i === 0 && "sticky left-0 z-10 bg-canvas",
                      )}
                    >
                      {shown || cell.text}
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
                      i === 0 && "sticky left-0 z-10 bg-canvas-subtle",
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
      </TableScroll>
      {(!hydrated || wide) && pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-border-muted px-4 py-2 max-md:hidden">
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
      {(!hydrated || !wide) && (page + 1) * PAGE < rows.length && (
        <button
          type="button"
          onClick={() => setPage(page + 1)}
          className="min-h-11 w-full border-t border-border-muted text-link focus-inside md:hidden"
        >
          Show more
        </button>
      )}
    </>
  );
}
