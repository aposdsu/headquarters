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
  birthdayParts,
  MONTHS,
  readNames,
  readPositions,
  writeNames,
  writePositions,
  type Column,
} from "@/server/members/table-view";

// The form control for one column's value, on the Edit details page and in
// Edit….

export const inputClass = (error?: string) =>
  cn(fieldClass(error), "lg:h-7 lg:px-2");

/** Escape puts back what's saved. */
function keys(revert: () => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") revert();
  };
}

/** One "X" per chosen member or position, each taken off by pressing it. */
function Chips({
  chips,
  onRemove,
}: {
  chips: { id: string; name: string }[];
  onRemove: (id: string) => void;
}) {
  if (!chips.length) return null;
  return (
    <ul className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <li key={chip.id}>
          <button
            type="button"
            aria-label={`Remove ${chip.name}`}
            onClick={() => onRemove(chip.id)}
            className={cn(
              "flex items-center gap-1 rounded-full border border-border-default px-2 whitespace-nowrap",
              TYPE.small,
            )}
          >
            {chip.name}
            <X aria-hidden className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  );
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
        <Chips
          chips={held.map((id) => ({ id, name: name(id) }))}
          onRemove={(gone) =>
            onChange(
              writePositions(
                held.filter((h) => h !== gone),
                byMistake,
              ),
            )
          }
        />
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

  if (column.type === "names") {
    const links = readNames(value);
    const name = (id: string) =>
      column.options?.find((o) => o.value === id)?.label ?? id;
    return (
      <div className="flex min-w-48 flex-col gap-1">
        <Chips
          chips={links.map((l) => ({
            id: l.memberId,
            name: name(l.memberId),
          }))}
          onRemove={(gone) =>
            onChange(writeNames(links.filter((l) => l.memberId !== gone)))
          }
        />
        <select
          {...shared}
          value=""
          onChange={(e) =>
            onChange(
              writeNames([
                ...links,
                { memberId: e.target.value, official: true },
              ]),
            )
          }
        >
          <option value="" disabled>
            Add a member
          </option>
          {column.options
            ?.filter((o) => !links.some((l) => l.memberId === o.value))
            .map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
        </select>
        {column.id === "bigs" &&
          links.map((l) => (
            <CheckboxRow
              key={l.memberId}
              className={TYPE.small}
              checked={!l.official}
              onCheckedChange={(on) =>
                onChange(
                  writeNames(
                    links.map((x) =>
                      x.memberId === l.memberId ? { ...x, official: !on } : x,
                    ),
                  ),
                )
              }
            >
              {name(l.memberId)} is an unofficial big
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
        {column.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  if (column.type === "birthday") {
    const { month, day } = birthdayParts(value);
    // Choosing one never fills in the other.
    const set = (m: string, d: string) => onChange(m || d ? `${m}-${d}` : "");
    return (
      <div id={id} className="flex gap-1">
        <select
          {...shared}
          id={undefined}
          aria-label={`${label ?? column.label}: month`}
          value={month}
          onChange={(e) => set(e.target.value, day)}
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
          onChange={(e) => set(month, e.target.value)}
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

  if (column.type === "paragraph") {
    return (
      <textarea
        {...shared}
        rows={4}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(shared.className, "h-auto py-1 lg:h-auto")}
      />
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
