"use client";

import { durationInWords, parseDuration } from "@/lib/duration";
import { cn } from "@/lib/utils";
import { Field, fieldClass } from "./ui/field";

// Duration field: one text field for a length of
// time, with what it read in words under it as the member types. Whether it
// can be read is checked on save, by the form.

export function DurationField({
  id,
  label,
  optional,
  hint,
  value,
  onChange,
  error,
  placeholder,
  className,
  disabled,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  /** Classes for the text field, such as a width that holds on phones too. */
  className?: string;
  disabled?: boolean;
}) {
  const minutes = value.trim() ? parseDuration(value) : null;
  return (
    <Field
      id={id}
      label={label}
      optional={optional}
      hint={hint}
      error={error}
      below={minutes !== null ? durationInWords(minutes) : null}
    >
      {(props) => (
        <input
          {...props}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode="decimal"
          maxLength={40}
          autoComplete="off"
          placeholder={placeholder}
          disabled={disabled}
          className={cn(
            fieldClass(error),
            "md:w-30",
            "disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
        />
      )}
    </Field>
  );
}
