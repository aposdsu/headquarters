"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// shadcn/ui's Switch, styled from DESIGN.md › Fields › Switch: a 32 × 20px
// track, green when on, with a white 16px knob. The button itself is the
// 44px tap area on phones and tablets (24px tall on desktop), so the
// accessibility scan measures the real target; the track is drawn inside it.
export function Switch({
  className,
  ...props
}: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "group inline-flex size-11 shrink-0 items-center justify-center disabled:cursor-not-allowed lg:h-6 lg:w-8 pointer-coarse:size-11",
        className,
      )}
      {...props}
      // The page's :focus-visible outline isn't in a layer, so a class can't
      // turn it off; the ring is drawn on the track instead.
      style={{ outline: "none", ...props.style }}
    >
      <span className="inline-flex h-5 w-8 shrink-0 items-center rounded-full border border-border-field bg-canvas-subtle group-focus-visible:outline-2 group-focus-visible:outline-(--focus-ring) group-disabled:opacity-50 group-data-[state=checked]:border-transparent group-data-[state=checked]:bg-button-primary">
        <SwitchPrimitive.Thumb className="block size-4 translate-x-px rounded-full border border-border-field bg-white transition-transform duration-150 data-[state=checked]:translate-x-[13px] data-[state=checked]:border-transparent motion-reduce:transition-none" />
      </span>
    </SwitchPrimitive.Root>
  );
}
