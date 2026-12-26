"use client";

import type { Ref } from "react";
import { Field, fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/utils";

// A system admin's first and last name, as setup, "What's your name?" and
// Settings › Your account ask for it.

export type NameValues = { firstName: string; lastName: string };
export type NameErrors = Partial<Record<keyof NameValues, string>>;

/** What's missing, worded as the members' own name fields are. */
// Placeholder copy: the design doesn't word these errors yet.
export function checkName(values: NameValues): NameErrors {
  const errors: NameErrors = {};
  if (!values.firstName.trim()) errors.firstName = "Enter your first name.";
  if (!values.lastName.trim()) errors.lastName = "Enter your last name.";
  return errors;
}

export function NameFields({
  values,
  errors,
  onChange,
  side,
  firstRef,
  lastRef,
}: {
  values: NameValues;
  errors: NameErrors;
  onChange: (values: NameValues) => void;
  /** Side by side from tablets up; stacked otherwise. */
  side?: boolean;
  firstRef?: Ref<HTMLInputElement>;
  lastRef?: Ref<HTMLInputElement>;
}) {
  const field = (
    key: keyof NameValues,
    label: string,
    autoComplete: string,
    ref?: Ref<HTMLInputElement>,
  ) => (
    <Field id={`system-admin-${key}`} label={label} error={errors[key]}>
      {(props) => (
        <input
          {...props}
          ref={ref}
          type="text"
          autoComplete={autoComplete}
          maxLength={50}
          value={values[key]}
          onChange={(e) => onChange({ ...values, [key]: e.target.value })}
          className={fieldClass(errors[key])}
        />
      )}
    </Field>
  );
  return (
    <div
      className={cn(
        "flex flex-col gap-4",
        side && "md:flex-row md:gap-4 md:*:flex-1",
      )}
    >
      {field("firstName", "First name", "given-name", firstRef)}
      {field("lastName", "Last name", "family-name", lastRef)}
    </div>
  );
}
