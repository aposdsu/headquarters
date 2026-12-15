import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Status label (shadcn's Badge, outline): 22px tall,
// a 1px border, the words centred on their capital height. Only the
// variants a screen has needed so far; add the rest from DESIGN.md as needed.

const VARIANT = {
  default: "border-border-default bg-canvas text-fg-muted",
  attention: "border-attention-fg bg-canvas text-attention-fg",
};

export function StatusLabel({
  variant = "default",
  children,
}: {
  variant?: keyof typeof VARIANT;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap",
        VARIANT[variant],
      )}
    >
      <span className="block leading-none [text-box:trim-both_cap_alphabetic]">
        {children}
      </span>
    </span>
  );
}
