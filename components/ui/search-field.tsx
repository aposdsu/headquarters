import { Search } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { fieldClass, fieldTap } from "./field";

/** A search field: the magnifier in it, its name as its placeholder, and a 44px tap area. */
export function SearchField({
  label,
  error,
  className,
  inputClassName,
  ...input
}: Omit<ComponentProps<"input">, "aria-label"> & {
  /** Its accessible name, and its placeholder unless it has another. */
  label: string;
  error?: string;
  /** For its place in the row; `inputClassName` is for the field itself. */
  className?: string;
  inputClassName?: string;
}) {
  return (
    <label className={cn(fieldTap, className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
      />
      <input
        type="search"
        placeholder={label}
        {...input}
        aria-label={label}
        className={cn(
          fieldClass(error),
          // An empty field's clear button is hidden but takes room, which cuts
          // off the placeholder on a phone.
          "pl-9 placeholder-shown:[&::-webkit-search-cancel-button]:hidden",
          inputClassName,
        )}
      />
    </label>
  );
}
