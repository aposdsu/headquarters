"use client";

import { Info } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// The info button after a term that needs explaining: a 16px info icon in a
// 24px button (a 44px tap area on phones). Hover or focus shows the text as a
// tooltip; a tap or Enter opens it in a popover, closed by Escape or a tap
// outside.

export function InfoButton({ term, text }: { term: string; text: string }) {
  return (
    <Popover>
      <Tooltip label={text}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`About ${term}`}
            className="relative inline-flex size-6 shrink-0 items-center justify-center rounded-md align-middle text-fg-muted before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 hover:bg-control-hover lg:before:hidden pointer-coarse:before:block"
          >
            <Info aria-hidden className="size-4" />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="start"
        collisionPadding={16}
        className={cn("max-w-[280px] p-3", TYPE.small)}
      >
        {text}
      </PopoverContent>
    </Popover>
  );
}
