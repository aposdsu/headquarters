"use client";

import { durationInWords, parseDuration } from "@/lib/duration";
import { cn } from "@/lib/utils";
import { Field } from "./ui/field";
import { fieldClass } from "./ui/field";

// DESIGN.md › Components › Duration field: one text field for a length of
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
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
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
          autoComplete="off"
          placeholder={placeholder}
          className={cn(fieldClass(error), "md:w-[120px]")}
        />
      )}
    </Field>
  );
}
