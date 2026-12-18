"use client";

import { Info } from "lucide-react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { TOOLTIP_CLASS, TooltipProvider } from "./tooltip";

// The info button after a term that needs explaining: a 16px info icon in a
// 24px button (a 44px tap area on phones). Hover or focus shows the text in a
// tooltip; a tap or Enter opens it in a popover, closed by Escape or a tap
// outside. The popover opens under the button starting at its left edge, or
// ending at its right edge for a button in the right half of the screen, so it
// never crosses the page's padding.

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
  // Closing the popover puts focus back on the button, which would show the
  // tooltip again with the same words. It stays shut until the pointer or
  // focus comes back to the button.
  const quiet = useRef(false);
  const wake = () => (quiet.current = false);
  return (
    <TooltipProvider>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setTip(false);
          quiet.current = !next;
        }}
      >
        <TooltipPrimitive.Root
          open={tip && !open}
          onOpenChange={(next) => {
            if (!next || !quiet.current) setTip(next);
          }}
        >
          <TooltipPrimitive.Trigger asChild>
            <PopoverTrigger asChild>
              {/* A span, so it still works inside a disabled fieldset. */}
              <span
                role="button"
                tabIndex={0}
                aria-label={`About ${term}`}
                onPointerEnter={wake}
                onBlur={wake}
                onClick={(e) => {
                  const { left } = e.currentTarget.getBoundingClientRect();
                  setAlign(left > window.innerWidth / 2 ? "end" : "start");
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.currentTarget.click();
                }}
                className="relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md align-middle text-fg-muted hover:bg-control-hover max-md:after:absolute max-md:after:-inset-2.5"
              >
                <Info aria-hidden className="size-4" />
              </span>
            </PopoverTrigger>
          </TooltipPrimitive.Trigger>
          <TooltipPrimitive.Portal>
            <TooltipPrimitive.Content
              side="bottom"
              sideOffset={4}
              className={TOOLTIP_CLASS}
            >
              {children}
            </TooltipPrimitive.Content>
          </TooltipPrimitive.Portal>
        </TooltipPrimitive.Root>
        <PopoverContent
          align={align}
          collisionPadding={16}
          className="max-w-[280px] p-3 text-xs leading-[18px]"
        >
          {children}
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}
