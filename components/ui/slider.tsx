"use client";

import { Slider as SliderPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// shadcn/ui's Slider: a 4px progress-track track filled with accent-emphasis
// and a 20px white knob with a border-field border.

export function Slider({
  className,
  "aria-label": label,
  ...props
}: ComponentProps<typeof SliderPrimitive.Root>) {
  return (
    <SliderPrimitive.Root
      className={cn(
        "relative flex h-11 w-full touch-none items-center select-none",
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1 grow rounded-full bg-progress-track">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-accent-emphasis" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={label}
        className="block size-5 rounded-full border border-border-field bg-white shadow-[0_1px_3px_rgba(31,35,40,0.2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-emphasis"
      />
    </SliderPrimitive.Root>
  );
}
