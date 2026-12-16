"use client";

import { Info } from "lucide-react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { TooltipProvider } from "./tooltip";

// The info button after a term that needs explaining: hover or focus shows the
// text in a tooltip, a tap or Enter keeps it open in a popover.

export function InfoButton({
  term,
  children,
}: {
  term: string;
  children: ReactNode;
}) {
  const [tip, setTip] = useState(false);
  const [open, setOpen] = useState(false);
  const [align, setAlign] = useState<"start" | "end">("start");
  return (
    <TooltipProvider>
      <Popover open={open} onOpenChange={setOpen}>
        <TooltipPrimitive.Root open={tip && !open} onOpenChange={setTip}>
          <TooltipPrimitive.Trigger asChild>
            <PopoverTrigger asChild>
              {/* A span, so it still works inside a disabled fieldset. */}
              <span
                role="button"
                tabIndex={0}
                aria-label={`About ${term}`}
                onClick={(e) => {
                  const { left } = e.currentTarget.getBoundingClientRect();
                  setAlign(left > window.innerWidth / 2 ? "end" : "start");
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.currentTarget.click();
                }}
                className="relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-muted max-md:after:absolute max-md:after:-inset-2.5"
              >
                <Info aria-hidden className="size-4" />
              </span>
            </PopoverTrigger>
          </TooltipPrimitive.Trigger>
          <TooltipPrimitive.Portal>
            <TooltipPrimitive.Content
              sideOffset={4}
              className="z-50 max-w-[250px] rounded-md bg-fg-default px-2 py-1 text-xs leading-[18px] text-canvas"
            >
              {children}
            </TooltipPrimitive.Content>
          </TooltipPrimitive.Portal>
        </TooltipPrimitive.Root>
        <PopoverContent
          align={align}
          className="max-w-[280px] p-3 text-xs leading-[18px]"
        >
          {children}
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}
