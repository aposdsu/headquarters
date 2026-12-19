"use client";

import type { ComponentProps } from "react";
import { ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";

// shadcn/ui's chart container: a Recharts chart that fills its box, its text
// in the label type and muted color.

export function ChartContainer({
  className,
  children,
}: {
  className?: string;
  children: ComponentProps<typeof ResponsiveContainer>["children"];
}) {
  return (
    <div
      className={cn(
        "w-full text-xs leading-[18px] tabular-nums [&_.recharts-cartesian-axis-tick_text]:fill-fg-muted [&_.recharts-surface]:outline-hidden",
        className,
      )}
    >
      <ResponsiveContainer
        width="100%"
        height="100%"
        initialDimension={{ width: 320, height: 240 }}
      >
        {children}
      </ResponsiveContainer>
    </div>
  );
}
