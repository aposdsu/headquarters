import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// A line of a chapter chat's settings: an icon or a photo, and its words.

export const line =
  "-mx-4 box-content flex min-h-13 w-full items-center gap-3.5 px-4 py-1.5 text-left [&>svg]:size-5 [&>svg]:shrink-0";
export const pressed =
  "focus-inside hover:bg-control-hover disabled:opacity-50";

export function Words({ label, note }: { label: string; note?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block">{label}</span>
      {note && (
        <span className={cn("block text-fg-muted", TYPE.small)}>{note}</span>
      )}
    </span>
  );
}
