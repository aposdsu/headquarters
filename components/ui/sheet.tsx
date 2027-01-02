"use client";

import { Dialog as SheetPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { useVisualViewportRoom } from "@/lib/use-visual-viewport-room";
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
  useVisualViewportRoom();
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-backdrop duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:ease-[cubic-bezier(0.4,0,1,1)] data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
      <SheetPrimitive.Content
        aria-describedby={undefined}
        className={cn(
          "fixed top-0 bottom-(--keyboard-inset,0px) z-50 flex flex-col bg-canvas pb-(--toast-room,0px) shadow-overlay duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:ease-[cubic-bezier(0.4,0,1,1)] data-[state=open]:animate-in motion-reduce:animate-none",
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
