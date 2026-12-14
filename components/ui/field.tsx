import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Fields: a label, its hint, the control and its
// error, and the text field's own look.

/** Small type: 13px on phones, 14px on tablets, 12px on desktop. */
export const small =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

/** A text field or select: 36px on phones, 40px on tablets, 32px on desktop. */
export const fieldClass = (error?: string) =>
  cn(
    "h-9 w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5",
    error ? "border-danger-fg" : "border-border-field",
  );

export type FieldProps = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

export function Field({
  id,
  label,
  optional = false,
  hint,
  error,
  below,
  children,
}: {
  id: string;
  label: string;
  /** Adds "Optional" after the label. */
  optional?: boolean;
  hint?: string;
  error?: string;
  /** A line under the control, such as a select's description; an error replaces it. */
  below?: ReactNode;
  children: (props: FieldProps) => ReactNode;
}) {
  const describedBy = [
    hint && `${id}-hint`,
    error ? `${id}-error` : below ? `${id}-below` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={id} className="block font-semibold">
        {label}
        {optional && (
          <span className="ml-1 font-normal text-fg-muted">Optional</span>
        )}
      </label>
      {hint && (
        <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", small)}>
          {hint}
        </p>
      )}
      <div className="mt-2">
        {children({
          id,
          "aria-describedby": describedBy || undefined,
          "aria-invalid": error ? true : undefined,
        })}
      </div>
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : (
        below && (
          <p id={`${id}-below`} className={cn("mt-1 text-fg-muted", small)}>
            {below}
          </p>
        )
      )}
    </div>
  );
}

export function FieldError({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className={cn("mt-1 flex gap-1 text-danger-fg", small)}>
      <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
      {children}
    </p>
  );
}
