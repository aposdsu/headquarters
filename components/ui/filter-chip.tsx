"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { TYPE } from "./type";

/** A filter that's on, as a button that takes it off. */
export function FilterChip({
  name,
  value,
  onRemove,
}: {
  name: string;
  value: string;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onRemove}
      className={cn(
        "relative flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2.5 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5 lg:before:hidden",
        TYPE.small,
      )}
    >
      <span className="sr-only">Remove filter: </span>
      <span className="text-fg-muted">{name}</span>{" "}
      <span className="font-semibold">{value}</span>
      <X aria-hidden className="size-3" />
    </button>
  );
}
