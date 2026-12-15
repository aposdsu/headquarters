import type { ReactNode } from "react";
import type { RequirementColor } from "@/lib/requirement-colors";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Status label › requirement: a filled label in the
// requirement's color, for requirement names and credit ("Service 3h").

export function RequirementLabel({
  color,
  children,
  className,
}: {
  color: RequirementColor;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] max-w-full items-center rounded-full border px-2 text-xs leading-[18px] font-medium whitespace-nowrap",
        className,
      )}
      style={{
        backgroundColor: `var(--cal-${color}-muted)`,
        borderColor: `var(--cal-${color}-border)`,
        color: `var(--cal-${color}-text)`,
      }}
    >
      {/* Even padding keeps descenders (g, y, p) inside the clip while the
          words stay centred on their capital height. */}
      <span className="truncate py-[3px] leading-none [text-box:trim-both_cap_alphabetic]">
        {children}
      </span>
    </span>
  );
}
