"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// shadcn/ui's Switch, styled from DESIGN.md › Fields › Switch: a 32 × 20px
// track, green when on, with a white 16px knob.
export function Switch({
  className,
  ...props
}: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "relative inline-flex h-5 w-8 shrink-0 items-center rounded-full border border-border-field bg-canvas-subtle disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-transparent data-[state=checked]:bg-button-primary",
        "before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 lg:before:hidden pointer-coarse:before:block",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4 translate-x-px rounded-full border border-border-field bg-white transition-transform duration-150 data-[state=checked]:translate-x-[13px] data-[state=checked]:border-transparent motion-reduce:transition-none" />
    </SwitchPrimitive.Root>
  );
}
