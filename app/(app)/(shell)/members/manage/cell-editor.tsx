"use client";

import { X } from "lucide-react";
import { useId, type KeyboardEvent } from "react";
import { PhoneInput } from "@/components/phone-input";
import { CheckboxRow } from "@/components/ui/checkbox";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { PHONE_HELP } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  MONTHS,
  readPositions,
  writePositions,
  type Column,
} from "@/server/members/table-view";

// The control for one column's value, in a table cell, on the Edit details
// page and in Edit….

export const inputClass = (error?: string) =>
  cn(fieldClass(error), "lg:h-7 lg:px-2");

/** Escape puts the cell back; Enter moves to the same column a row down. */
function keys(revert: () => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") revert();
    if (e.key !== "Enter") return;
    e.preventDefault();
    const cell = e.currentTarget.closest("td");
    const below = cell?.parentElement?.nextElementSibling?.children;
    below?.[cell!.cellIndex]?.querySelector<HTMLElement>("input")?.focus();
  };
}

export function CellEditor({
  column,
  value,
  saved,
  onChange,
  label,
  id,
  error,
}: {
  column: Column;
  value: string;
  /** What Escape goes back to. */
  saved: string;
  onChange: (value: string) => void;
  /** Its accessible name where there's no visible label. */
  label?: string;
  id?: string;
  error?: string;
}) {
  const helpId = useId();
  const shared = {
    id,
    "aria-label": label,
    "aria-invalid": error ? (true as const) : undefined,
    className: cn(
      inputClass(error),
      "min-w-36",
      value !== saved && "bg-attention-muted",
    ),
  };

  if (column.type === "positions") {
    const { held, byMistake } = readPositions(value);
    const off = readPositions(saved).held.filter((id) => !held.includes(id));
    const name = (option: string) =>
      column.options?.find((o) => o.value === option)?.label ?? option;
    return (
      <div className="flex min-w-48 flex-col gap-1">
        {held.length > 0 && (
          <ul className="flex flex-wrap gap-1">
            {held.map((option) => (
              <li key={option}>
                <button
                  type="button"
                  aria-label={`Remove ${name(option)}`}
                  onClick={() =>
                    onChange(
                      writePositions(
                        held.filter((h) => h !== option),
                        byMistake,
                      ),
                    )
                  }
                  className={cn(
                    "flex items-center gap-1 rounded-full border border-border-default px-2 whitespace-nowrap",
                    TYPE.small,
                  )}
                >
                  {name(option)}
                  <X aria-hidden className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <select
          {...shared}
          value=""
          onChange={(e) => {
            // Not every browser focuses a select on picking, and a text cell
            // left focused would still take the next Escape.
            e.target.focus();
            onChange(writePositions([...held, e.target.value], byMistake));
          }}
        >
          <option value="" disabled>
            Add a position
          </option>
          {column.options
            ?.filter((o) => !held.includes(o.value))
            .map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
        </select>
        {column.keepsDates &&
          off.map((id) => (
            <CheckboxRow
              key={id}
              className={TYPE.small}
              checked={byMistake.includes(id)}
              onCheckedChange={(on) =>
                onChange(
                  writePositions(
                    held,
                    on ? [...byMistake, id] : byMistake.filter((m) => m !== id),
                  ),
                )
              }
            >
              Added to {name(id)} by mistake
            </CheckboxRow>
          ))}
      </div>
    );
  }

  if (column.type === "choice") {
    return (
      <select
        {...shared}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {/* A status, once set, can't be taken away. */}
        <option value="" disabled={column.id === "status"}>
          —
        </option>
        {(column.editOptions ?? column.options)?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  if (column.type === "birthday") {
    const [month = "", day = ""] = value.split("-");
    const set = (m: string, d: string) => onChange(m || d ? `${m}-${d}` : "");
    return (
      <div id={id} className="flex gap-1">
        <select
          {...shared}
          id={undefined}
          aria-label={`${label ?? column.label}: month`}
          value={month}
          onChange={(e) => set(e.target.value, day || "01")}
          className={cn(shared.className, "min-w-28")}
        >
          <option value="">—</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={String(i + 1).padStart(2, "0")}>
              {m}
            </option>
          ))}
        </select>
        <select
          {...shared}
          id={undefined}
          aria-label={`${label ?? column.label}: day`}
          value={day}
          onChange={(e) => set(month || "01", e.target.value)}
          className={cn(shared.className, "w-16 min-w-16")}
        >
          <option value="">—</option>
          {Array.from({ length: 31 }, (_, i) => (
            <option key={i} value={String(i + 1).padStart(2, "0")}>
              {i + 1}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (column.id === "phone") {
    return (
      <>
        <PhoneInput
          {...shared}
          // Another member's number, never the officer's own.
          autoComplete="off"
          className={cn(shared.className, "peer")}
          aria-describedby={helpId}
          value={value}
          onChange={onChange}
          onKeyDown={keys(() => onChange(saved))}
        />
        {/* In a table, which has no label above it, only while typing. */}
        <p
          id={helpId}
          className={cn(
            "mt-1 whitespace-nowrap text-fg-muted",
            TYPE.small,
            !id && "sr-only peer-focus:not-sr-only",
          )}
        >
          {PHONE_HELP}
        </p>
      </>
    );
  }

  return (
    <input
      {...shared}
      type={column.type === "date" ? "date" : "text"}
      inputMode={column.type === "email" ? "email" : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={keys(() => onChange(saved))}
    />
  );
}
