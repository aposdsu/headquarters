"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useParts } from "./context";
import type { Choice, ScreenPart } from "./part";

// What can be done with a message, from the parts: a menu on the button that
// opens it.

type At = Omit<
  ComponentProps<NonNullable<ScreenPart["AboveOptions"]>>,
  "close"
>;

export function MessageOptions({
  at,
  label,
  options,
  className,
  children,
}: {
  /** The message they're for. */
  at: At;
  label: string;
  options: readonly Choice[];
  className: string;
  children: ReactNode;
}) {
  const parts = useParts();
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label={label}
        className={cn("flex shrink-0 items-center justify-center", className)}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {parts.map(
          ({ AboveOptions }, i) =>
            AboveOptions && (
              <AboveOptions key={i} {...at} close={() => setOpen(false)} />
            ),
        )}
        {options.map(({ label: words, icon: Icon, danger, choose }) => (
          <DropdownMenuItem
            key={words}
            onSelect={choose}
            className={cn(danger && "text-danger-fg [&_svg]:text-current")}
          >
            <Icon aria-hidden />
            {words}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
