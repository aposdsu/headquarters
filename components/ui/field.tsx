import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TYPE } from "./type";

// Fields: the label, its hint, the control and its error. The control's height
// matches the buttons': 36px on phones, 40px on tablets, 32px on desktop.

/**
 * A text field, select or text box's classes, red-bordered while it's wrong.
 * A text box takes its height from its rows or its text at every width: a
 * plain h-auto would lose to the tablet and desktop heights.
 */
export const fieldClass = (error?: string) =>
  cn(
    "h-9 w-full max-w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5 [textarea&]:h-auto",
    error ? "border-danger-fg" : "border-border-field",
  );

/**
 * For a `label` around a text field with no label above it to tap, such as one
 * in a row: its tap area is 44px, and the part past the field's own edge puts
 * the cursor in it. It stays under the field, so a tap in the text still puts
 * the cursor there. The field keeps its own `aria-label`.
 */
export const fieldTap =
  "relative isolate block before:absolute before:inset-x-0 before:top-1/2 before:-z-1 before:h-full before:min-h-11 before:-translate-y-1/2 lg:before:hidden pointer-coarse:before:block";

/** For a field-shaped button: a chosen value too long for one line wraps, and the field gets taller. */
export const wrapsValue =
  "h-auto min-h-9 py-1 md:h-auto md:min-h-10 lg:h-auto lg:min-h-8";

export type FieldControlProps = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

/** A label, its hint, the control and its error. */
export function Field({
  id,
  label,
  optional = false,
  info,
  aside,
  hint,
  noteId,
  error,
  below,
  children,
}: {
  id: string;
  label: ReactNode;
  /** Adds "(Optional)" after the label. */
  optional?: boolean;
  /** An info button right after the label. */
  info?: ReactNode;
  /** Right-aligned on the label's line, such as "Forgot password?". */
  aside?: ReactNode;
  /** Plain words, but for a link that follows them. */
  hint?: ReactNode;
  /**
   * The id of a line `children` shows beside the control, such as who sees the
   * answer, so a screen reader reads it with the field.
   */
  noteId?: string;
  error?: ReactNode;
  /**
   * A line under the control, such as the chosen option's description or
   * what a duration field read. An error takes its place.
   */
  below?: ReactNode;
  children: (props: FieldControlProps) => ReactNode;
}) {
  const describedBy = [
    hint && `${id}-hint`,
    noteId,
    error ? `${id}-error` : below ? `${id}-below` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const labelled = (
    <label htmlFor={id} className="block font-semibold">
      {label}
      {optional && (
        <span className="font-normal text-fg-muted"> (Optional)</span>
      )}
    </label>
  );
  return (
    <div>
      {aside ? (
        <div className="flex items-baseline justify-between gap-2">
          {labelled}
          {aside}
        </div>
      ) : info ? (
        <div className="flex items-center gap-1">
          {labelled}
          {info}
        </div>
      ) : (
        labelled
      )}
      {hint && (
        <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", TYPE.small)}>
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
          <p
            id={`${id}-below`}
            className={cn("mt-1 text-fg-muted", TYPE.small)}
          >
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
    <p id={id} className={cn("mt-1 flex gap-1 text-danger-fg", TYPE.small)}>
      <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
      {children}
    </p>
  );
}
