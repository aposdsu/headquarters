import type { ReactNode } from "react";
import { Field, fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/** A short number field with its unit after it. */
export function NumberField({
  id,
  label,
  value,
  onChange,
  suffix,
  hint,
  error,
  optional,
  info,
  wide = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  suffix?: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  info?: ReactNode;
  /** 120px rather than 96px. */
  wide?: boolean;
}) {
  return (
    <Field
      id={id}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      info={info}
    >
      {(props) => (
        <span className="flex items-center gap-2">
          <input
            {...props}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={cn(
              fieldClass(error),
              "tabular-nums disabled:opacity-50",
              wide ? "w-[120px]" : "w-24",
            )}
          />
          {suffix && <span className="text-fg-muted">{suffix}</span>}
        </span>
      )}
    </Field>
  );
}

/** What was typed as a number; anything else becomes 0, which every range refuses. */
export const toNumber = (value: string) =>
  Number(value.replaceAll(",", "").trim()) || 0;
