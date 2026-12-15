import { CircleAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Fields, for a text input: the label above (600)
// with an optional link beside it, an optional hint
// between it and the field, and the error 4px under the field.

export const smallText =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

/** A text field: 40px on phones and tablets, 32px on desktop. */
export const fieldClass = (error?: string) =>
  cn(
    "h-10 w-full rounded-md border bg-canvas px-3 text-base leading-6 lg:h-8 lg:text-sm lg:leading-5",
    error ? "border-danger-fg" : "border-border-field",
  );

export function InputField({
  id,
  label,
  aside,
  hint,
  error,
  ...input
}: {
  id: string;
  label: string;
  /** Right-aligned on the label's line, such as "Forgot password?". */
  aside?: ReactNode;
  hint?: string;
  error?: string;
} & ComponentProps<"input">) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="font-semibold">
          {label}
        </label>
        {aside}
      </div>
      {hint && (
        <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", smallText)}>
          {hint}
        </p>
      )}
      <input
        id={id}
        aria-describedby={describedBy || undefined}
        aria-invalid={error ? true : undefined}
        className={cn(fieldClass(error), "mt-2")}
        {...input}
      />
      {error && (
        <p
          id={`${id}-error`}
          className={cn("mt-1 flex gap-1 text-danger-fg", smallText)}
        >
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
