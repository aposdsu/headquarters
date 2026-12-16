"use client";

import { fieldClass, type FieldControlProps } from "@/components/ui/field";
import { cn } from "@/lib/utils";

// What Edit profile and onboarding share for filling in profile fields.

/** The pronouns members pick from; anything else is "Something else". */
export const PRONOUNS = ["he/him", "she/her", "they/them"];
export const OTHER_PRONOUNS = "other";

export const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  }),
);
export const daysIn = (month: string) =>
  month ? new Date(Date.UTC(2000, Number(month), 0)).getUTCDate() : 31;

/** The control for a field by its kind: a text area, select, date or text box. */
export function FieldByKind({
  field,
  props,
  value,
  disabled = false,
  error,
  onChange,
}: {
  field: {
    kind: "short-text" | "paragraph" | "date" | "choice";
    options: string[];
  };
  props: FieldControlProps;
  value: string;
  disabled?: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  if (field.kind === "paragraph") {
    return (
      <textarea
        {...props}
        value={value}
        disabled={disabled}
        rows={3}
        onChange={(e) => onChange(e.target.value)}
        className={cn(fieldClass(error), "h-auto py-1.5")}
      />
    );
  }
  if (field.kind === "choice") {
    return (
      <select
        {...props}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={fieldClass(error)}
      >
        {/* Placeholder copy, not yet worded by the designer. */}
        <option value="">Choose one</option>
        {field.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      {...props}
      type={field.kind === "date" ? "date" : "text"}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="off"
      className={fieldClass(error)}
    />
  );
}
