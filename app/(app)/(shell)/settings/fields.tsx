import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// The Settings forms' shared parts (DESIGN.md › Fields).

export const field = (error?: string) =>
  cn(
    "h-9 w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5",
    error ? "border-danger-fg" : "border-border-field",
  );

export const small =
  "text-[13px] leading-[18px] md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]";

/** A label, its hint, the control and its error (DESIGN.md › Fields). */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (props: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: true;
  }) => ReactNode;
}) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={id} className="block font-semibold">
        {label}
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
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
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
