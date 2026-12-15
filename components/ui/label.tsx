import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TYPE } from "./type";

// DESIGN.md › Components › Status label (outline, 22px, never wraps) and
// Counter (20px, counter-bg, tabular). Words are centred on their capital
// height with text-box where the browser has it.

const VARIANT = {
  default: "border-border-default text-fg-muted",
  accent: "border-link text-link",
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
        "inline-flex h-[22px] shrink-0 items-center rounded-full border px-2 whitespace-nowrap",
        TYPE.label,
        VARIANT[variant],
      )}
    >
      <span className="leading-none [text-box:trim-both_cap_alphabetic]">
        {children}
      </span>
    </span>
  );
}

export function Counter({ children }: { children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-[22px] items-center justify-center rounded-full bg-counter-bg px-[7px] text-fg-default tabular-nums",
        TYPE.label,
      )}
    >
      <span className="leading-none [text-box:trim-both_cap_alphabetic]">
        {children}
      </span>
    </span>
  );
}
