"use client";

import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useReturnFocus } from "./return-focus";

// shadcn/ui's Dialog: a sheet from
// the bottom on phones (12px top corners, a grab handle, at most 90% tall),
// and a centred 480px dialog on tablet and desktop.

/** On a field whose open list Escape closes before the dialog it's in. */
export const ESCAPE_CLOSES_LIST = { "data-escape-closes-list": "" };

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  title,
  description,
  footer,
  children,
  className,
  hideX = false,
  bodyClassName,
  onCloseAutoFocus: own,
  onEscapeKeyDown,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Content>, "title"> & {
  title: string;
  /** Leaves out the corner X, for a dialog whose one button is "Close". */
  hideX?: boolean;
  /** For a body that ends in its own pinned buttons, say. */
  bodyClassName?: string;
  description?: ReactNode;
  /** The buttons; null for a sheet the x closes. */
  footer: ReactNode;
}) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus(own);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-backdrop data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
      <DialogPrimitive.Content
        {...(description ? {} : { "aria-describedby": undefined })}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-lg border border-border-default bg-canvas text-[15px] leading-[22px] shadow-overlay duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom motion-reduce:animate-none",
          "md:inset-x-auto md:top-1/2 md:bottom-auto md:left-[calc(50%+48px)] md:w-[min(480px,calc(100vw-96px-48px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:data-[state=closed]:slide-out-to-bottom-2 md:data-[state=open]:slide-in-from-bottom-2 lg:left-1/2 lg:w-[480px] lg:text-sm lg:leading-5",
          className,
        )}
        onCloseAutoFocus={onCloseAutoFocus}
        // Radix hears Escape before the field does, so without this it would
        // close the dialog while the field's list is still open.
        onEscapeKeyDown={(e) => {
          onEscapeKeyDown?.(e);
          const at = e.target;
          if (at instanceof Element && at.matches("[data-escape-closes-list]"))
            e.preventDefault();
        }}
        {...props}
      >
        {noteOpener}
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-8 shrink-0 rounded-full bg-border-default md:hidden"
        />
        <div className="flex items-start justify-between gap-2 p-4">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-base leading-6 font-semibold">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="mt-1">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          {!hideX && (
            <DialogPrimitive.Close
              aria-label="Close"
              className="-m-1 flex size-10 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover lg:size-8"
            >
              <X aria-hidden className="size-4" />
            </DialogPrimitive.Close>
          )}
        </div>
        {children && (
          <div
            className={cn(
              "min-h-0 flex-1 overflow-y-auto px-4 pb-4",
              bodyClassName,
            )}
          >
            {children}
          </div>
        )}
        {footer && (
          <div className="flex flex-col-reverse gap-2 border-t border-border-default p-4 md:flex-row md:justify-end [&>*]:w-full md:[&>*]:w-auto">
            {footer}
          </div>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
