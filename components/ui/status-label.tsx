import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Status label (shadcn's Badge, outline): 22px tall,
// the words centred on their capital height, never wrapping. The variant sets
// the text and border color.

const VARIANT = {
  default: "border-border-default text-fg-muted",
  accent: "border-link text-link",
  success: "border-success-fg text-success-fg",
  attention: "border-attention-fg text-attention-fg",
  danger: "border-danger-fg text-danger-fg",
  done: "border-done-fg text-done-fg",
};

export function StatusLabel({
  variant = "default",
  children,
  className,
}: {
  variant?: keyof typeof VARIANT;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center rounded-full border px-2 text-xs leading-[18px] font-medium whitespace-nowrap md:text-[13px] md:leading-5 lg:text-xs lg:leading-[18px]",
        VARIANT[variant],
        className,
      )}
    >
      {/* Centred on the capitals; browsers without text-box centre the line. */}
      <span className="block leading-none [text-box:trim-both_cap_alphabetic]">
        {children}
      </span>
    </span>
  );
}
