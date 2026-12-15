"use client";

import { Bookmark, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  CONDITIONS,
  conditionsFor,
  NAME_COLUMN,
  NO_FILTER,
  type Column,
  type Filter,
} from "@/server/members/table-view";
import { inputClass } from "./cell-editor";

// The officer table's filters: the everyday ones, always there, then a row
// for any other column.

const SIGNED_IN = [
  ["", "Any time"],
  ["7", "In the last 7 days"],
  ["30", "In the last 30 days"],
  ["not-30", "Not in the last 30 days"],
  ["never", "Never"],
] as const;

const EVERYDAY = [
  ["status", "status", "Status", "Any status"],
  ["position", "position", "Position", "Any position"],
  ["pnm-class", "pnmClass", "PNM class", "Any PNM class"],
] as const;

export const signedInLabel = (value: Filter["signedIn"]) =>
  SIGNED_IN.find(([v]) => v === value)![1];

function Labelled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block font-semibold">{label}</span>
      {children}
    </label>
  );
}

export function FilterPanel({
  columns,
  filter,
  onChange,
  saved,
  onSave,
}: {
  columns: Column[];
  filter: Filter;
  onChange: (filter: Filter) => void;
  saved: { name: string; filter: unknown }[];
  onSave: () => void;
}) {
  const all = [NAME_COLUMN, ...columns];
  const column = (id: string) => all.find((c) => c.id === id);
  const setRow = (at: number, row: Partial<Filter["rows"][number]>) =>
    onChange({
      ...filter,
      rows: filter.rows.map((r, i) => (i === at ? { ...r, ...row } : r)),
    });

  return (
    <div className="flex flex-col gap-4">
      {saved.length > 0 && (
        <Labelled label="Saved filters">
          <select
            value=""
            onChange={(e) => {
              const found = saved.find((s) => s.name === e.target.value);
              if (found) {
                onChange({ ...NO_FILTER, ...(found.filter as Filter) });
              }
            }}
            className={inputClass()}
          >
            <option value="" disabled>
              Choose a saved filter
            </option>
            {saved.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        </Labelled>
      )}
      {EVERYDAY.map(([id, key, label, any]) => (
        <Labelled key={id} label={label}>
          {/* Each choice adds to the ones on; the chips take them off. */}
          <select
            value=""
            onChange={(e) =>
              onChange({ ...filter, [key]: [...filter[key], e.target.value] })
            }
            className={inputClass()}
          >
            <option value="" disabled>
              {filter[key].length
                ? filter[key]
                    .map(
                      (v) =>
                        column(id)?.options?.find((o) => o.value === v)
                          ?.label ?? v,
                    )
                    .join(", ")
                : any}
            </option>
            {column(id)
              ?.options?.filter((o) => !filter[key].includes(o.value))
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
          </select>
        </Labelled>
      ))}
      <Labelled label="Last signed in">
        <select
          value={filter.signedIn}
          onChange={(e) =>
            onChange({
              ...filter,
              signedIn: e.target.value as Filter["signedIn"],
            })
          }
          className={inputClass()}
        >
          {SIGNED_IN.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Labelled>
      <div>
        {column("email-bounces") && (
          <CheckboxRow
            checked={filter.bounces}
            onCheckedChange={(bounces) => onChange({ ...filter, bounces })}
          >
            Email bounces
          </CheckboxRow>
        )}
        {column("two-step") && (
          <CheckboxRow
            checked={filter.twoStepOff}
            onCheckedChange={(twoStepOff) =>
              onChange({ ...filter, twoStepOff })
            }
          >
            Two-step sign-in off
          </CheckboxRow>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className={cn("font-semibold text-fg-muted", TYPE.small)}>
          More filters
        </h3>
        {filter.rows.map((row, at) => {
          const chosen = column(row.column);
          const conditions = conditionsFor(chosen?.type ?? "text");
          const needsValue = !["empty", "not-empty", "last-30"].includes(
            row.condition,
          );
          return (
            <div key={at} className="flex flex-wrap gap-2">
              <select
                aria-label="Column"
                value={row.column}
                onChange={(e) =>
                  setRow(at, {
                    column: e.target.value,
                    condition: conditionsFor(column(e.target.value)!.type)[0]!,
                    value: "",
                  })
                }
                className={cn(inputClass(), "w-auto flex-1")}
              >
                <option value="" disabled>
                  Column
                </option>
                {all.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Condition"
                value={row.condition}
                onChange={(e) => setRow(at, { condition: e.target.value })}
                className={cn(inputClass(), "w-auto flex-1")}
              >
                {conditions.map((c) => (
                  <option key={c} value={c}>
                    {CONDITIONS[c]}
                  </option>
                ))}
              </select>
              {needsValue &&
                (chosen?.options && chosen.type !== "date" ? (
                  <select
                    aria-label="Value"
                    value={row.value}
                    onChange={(e) => setRow(at, { value: e.target.value })}
                    className={cn(inputClass(), "w-auto flex-1")}
                  >
                    <option value="" disabled>
                      Value
                    </option>
                    {chosen.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    aria-label="Value"
                    type={
                      chosen?.type === "date" || chosen?.type === "instant"
                        ? "date"
                        : "text"
                    }
                    value={row.value}
                    onChange={(e) => setRow(at, { value: e.target.value })}
                    className={cn(inputClass(), "w-auto min-w-0 flex-1")}
                  />
                ))}
              <Button
                variant="invisible"
                size="icon"
                aria-label="Remove this filter"
                onClick={() =>
                  onChange({
                    ...filter,
                    rows: filter.rows.filter((_, i) => i !== at),
                  })
                }
              >
                <X aria-hidden />
              </Button>
            </div>
          );
        })}
        <Button
          variant="invisible"
          className="self-start"
          onClick={() =>
            onChange({
              ...filter,
              rows: [
                ...filter.rows,
                { column: "", condition: "contains", value: "" },
              ],
            })
          }
        >
          <Plus aria-hidden />
          Add a filter
        </Button>
      </div>
      <button
        type="button"
        onClick={onSave}
        className="flex items-center gap-2 self-start text-link"
      >
        <Bookmark aria-hidden className="size-4" />
        Save this filter
      </button>
      <button
        type="button"
        onClick={() => onChange(NO_FILTER)}
        className="self-start text-link"
      >
        Clear all
      </button>
    </div>
  );
}
