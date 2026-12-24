"use client";

import { Dialog as SheetPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { DialogError } from "./dialog-error";
import { useReturnFocus } from "./return-focus";

// shadcn/ui's Sheet.
// Only the left side so far (the phone menu drawer and the tablet's More).

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;
export const SheetTitle = SheetPrimitive.Title;

export function SheetContent({
  className,
  children,
  onCloseAutoFocus: own,
  ...props
}: ComponentProps<typeof SheetPrimitive.Content>) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus(own);
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-backdrop duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:ease-[cubic-bezier(0.4,0,1,1)] data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
      <SheetPrimitive.Content
        aria-describedby={undefined}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[min(20rem,85vw)] flex-col rounded-r-lg border-r border-border-default bg-canvas shadow-overlay duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:ease-[cubic-bezier(0.4,0,1,1)] data-[state=closed]:slide-out-to-left data-[state=open]:animate-in data-[state=open]:slide-in-from-left motion-reduce:animate-none",
          className,
        )}
        onCloseAutoFocus={onCloseAutoFocus}
        {...props}
      >
        {noteOpener}
        <DialogError className="shrink-0 p-4" />
        {children}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}
