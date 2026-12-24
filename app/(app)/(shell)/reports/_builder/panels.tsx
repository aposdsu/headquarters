"use client";

import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FilterLines } from "@/components/filter-lines";
import { CheckboxRow } from "@/components/ui/checkbox";
import { fieldClass, fieldTap } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import {
  conditionsOf,
  type FilterRow,
  type ReportColumn,
} from "@/lib/report-builder";
import { cn } from "@/lib/utils";
import { CONDITIONS } from "@/server/members/table-view";

// The builder's two panels: which columns the table has, in what order, and
// which rows it keeps.

export function ColumnsPanel({
  columns,
  chosen,
  onChange,
}: {
  /** Every column the officer may see. */
  columns: ReportColumn[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) {
  // The chosen ones first, in the order they show.
  const list = [
    ...chosen.flatMap((key) => columns.find((c) => c.key === key) ?? []),
    ...columns.filter((c) => !chosen.includes(c.key)),
  ];
  const move = (at: number, by: -1 | 1) => {
    const next = [...chosen];
    [next[at], next[at + by]] = [next[at + by]!, next[at]!];
    onChange(next);
  };
  return (
    <div>
      <p className={cn("text-fg-muted", TYPE.small)}>
        Only columns you&rsquo;re allowed to see are listed.
      </p>
      <ul className="mt-2">
        {list.map((c) => {
          const at = chosen.indexOf(c.key);
          return (
            <li key={c.key} className="flex flex-wrap items-center gap-1">
              <CheckboxRow
                className="min-w-20 flex-1"
                checked={at >= 0}
                // A table always keeps one column.
                disabled={at >= 0 && chosen.length === 1}
                onCheckedChange={(on) =>
                  onChange(
                    on ? [...chosen, c.key] : chosen.filter((k) => k !== c.key),
                  )
                }
              >
                {c.label}
              </CheckboxRow>
              {at >= 0 && (
                <>
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Move ${c.label} up`}
                    disabled={at === 0}
                    onClick={() => move(at, -1)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Move ${c.label} down`}
                    disabled={at === chosen.length - 1}
                    onClick={() => move(at, 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function FiltersPanel({
  columns,
  rows,
  onChange,
}: {
  columns: ReportColumn[];
  rows: FilterRow[];
  onChange: (rows: FilterRow[]) => void;
}) {
  const setRow = (at: number, row: Partial<FilterRow>) =>
    onChange(rows.map((r, i) => (i === at ? { ...r, ...row } : r)));
  const typeOf = (key: string) =>
    columns.find((c) => c.key === key)?.type ?? "text";
  return (
    <div data-kept-with-page className="flex flex-col gap-3">
      {rows.length > 0 && (
        <div className="flex flex-col gap-4">
          {rows.map((row, at) => (
            <FilterLines
              key={at}
              column={
                <Select
                  aria-label="Column"
                  placeholder="Column"
                  value={row.column}
                  onChange={(column) =>
                    setRow(at, {
                      column,
                      condition: conditionsOf(typeOf(column))[0]!,
                      value: "",
                    })
                  }
                  options={columns.map((c) => ({
                    value: c.key,
                    label: c.label,
                  }))}
                />
              }
              condition={
                <Select
                  aria-label="Condition"
                  value={row.condition}
                  onChange={(condition) => setRow(at, { condition })}
                  options={conditionsOf(typeOf(row.column)).map((c) => ({
                    value: c,
                    label: CONDITIONS[c],
                  }))}
                />
              }
              value={
                !["empty", "not-empty", "last-30"].includes(row.condition) && (
                  <label className={fieldTap}>
                    <input
                      aria-label="Value"
                      type={typeOf(row.column) === "date" ? "date" : "text"}
                      value={row.value}
                      maxLength={200}
                      onChange={(e) => setRow(at, { value: e.target.value })}
                      className={fieldClass()}
                    />
                  </label>
                )
              }
              onRemove={() => onChange(rows.filter((_, i) => i !== at))}
            />
          ))}
        </div>
      )}
      <Button
        variant="invisible"
        className="self-start"
        disabled={rows.length >= 20}
        onClick={() =>
          onChange([...rows, { column: "", condition: "contains", value: "" }])
        }
      >
        <Plus aria-hidden />
        Add a filter
      </Button>
      {rows.length > 0 && (
        <button
          type="button"
          onClick={() => onChange([])}
          className="self-start text-link"
        >
          Clear all
        </button>
      )}
    </div>
  );
}
