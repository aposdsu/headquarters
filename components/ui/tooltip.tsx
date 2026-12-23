"use client";

import { Tooltip as TooltipPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { lastInputWasPointer, useLastInput } from "@/lib/last-input";

// shadcn/ui's Tooltip: inverted, small
// type, 400ms delay, for naming icon-only buttons.

/** The tooltip's look, shared with the info button's, which keeps its own tooltip. */
export const TOOLTIP_CLASS =
  "z-50 max-w-[250px] rounded-md bg-fg-default px-2 py-1 text-xs leading-[18px] text-canvas duration-80 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 motion-reduce:animate-none";

export function TooltipProvider({ children }: { children: ReactNode }) {
  useLastInput();
  return (
    <TooltipPrimitive.Provider delayDuration={400}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({
  label,
  side = "bottom",
  children,
}: {
  /** Left out while there's nothing to say, so the button stays the same one. */
  label?: string;
  side?: "bottom" | "right";
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger
        asChild
        // Only the keyboard's focus opens it, not focus moved here after a press.
        onFocus={(e) => {
          if (lastInputWasPointer()) e.preventDefault();
        }}
      >
        {children}
      </TooltipPrimitive.Trigger>
      {label && (
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={side === "right" ? 8 : 4}
            className={TOOLTIP_CLASS}
          >
            {label}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      )}
    </TooltipPrimitive.Root>
  );
}
