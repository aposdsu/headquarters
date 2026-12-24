"use client";

import { readMoney, moneyText } from "@/lib/money";
import { cn } from "@/lib/utils";
import { fieldTap } from "@/components/ui/field";
import { fieldClass, type FieldControlProps } from "./ui/field";

// The money field: "$" inside on the left, the amount typed after it, shown
// with two decimals once the field loses focus ("85" becomes "85.00"). 160px
// in forms and dialogs, 120px inside a table or box row; never full width.

export function MoneyInput({
  value,
  onChange,
  inRow = false,
  placeholder,
  disabled,
  className,
  ...control
}: FieldControlProps & {
  value: string;
  onChange: (value: string) => void;
  /** 120px, for a field inside a table or box row. */
  inRow?: boolean;
  /** Shown with no "$" while the field is empty ("No dues"). */
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const empty = !value;
  // An empty field with a placeholder hides the "$", so it never reads "$ No dues".
  const dollar = !(empty && placeholder);
  return (
    <label className={cn(fieldTap, inRow ? "w-30" : "w-40", className)}>
      {dollar && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-fg-muted"
        >
          $
        </span>
      )}
      <input
        {...control}
        type="text"
        inputMode="decimal"
        maxLength={30}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          const cents = readMoney(value, { allowZero: true });
          if (typeof cents === "number") onChange(moneyText(cents));
        }}
        className={cn(
          fieldClass(control["aria-invalid"] ? "error" : undefined),
          "tabular-nums",
          dollar && "pl-[calc(0.75rem+1ch+8px)]",
        )}
      />
    </label>
  );
}
