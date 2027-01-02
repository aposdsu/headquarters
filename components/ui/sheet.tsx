"use client";

import { Dialog as SheetPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { useReturnFocus } from "./return-focus";

// shadcn/ui's Sheet.
// The left side holds the phone menu drawer and the tablet's More; the right
// side, the details panel.

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;
export const SheetTitle = SheetPrimitive.Title;

export function SheetContent({
  className,
  children,
  onCloseAutoFocus: own,
  side = "left",
  ...props
}: ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "left" | "right";
}) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus(own);
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-backdrop motion-coming-and-going data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <SheetPrimitive.Content
        aria-describedby={undefined}
        className={cn(
          "fixed inset-y-0 z-50 flex flex-col bg-canvas pb-[calc(var(--toast-room,0px)+env(safe-area-inset-bottom))] shadow-overlay will-change-transform motion-coming-and-going data-[state=closed]:animate-out data-[state=open]:animate-in",
          side === "left"
            ? "left-0 w-[min(20rem,85vw)] rounded-r-lg border-r border-border-default data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left"
            : "right-0 w-[min(480px,100vw)] border-l border-border-default data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          className,
        )}
        onCloseAutoFocus={onCloseAutoFocus}
        {...props}
      >
        {noteOpener}
        {children}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}
