import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { TYPE } from "./type";

/** A key to press, drawn as a small key. */
export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "shrink-0 rounded-[4px] border border-border-default px-1.5 py-0.5 font-sans text-fg-muted",
        TYPE.small,
        className,
      )}
      {...props}
    />
  );
}
