"use client";

import { CircleAlert, Check, X } from "lucide-react";
import { Toaster as Sonner, toast } from "sonner";

// Toast (sonner): bottom of the screen on phones, above the tab
// bar; bottom right on tablet and desktop. 4 seconds; errors stay until
// dismissed.
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      duration={4000}
      offset={24}
      mobileOffset={{ bottom: "calc(56px + env(safe-area-inset-bottom))" }}
      icons={{
        close: <X aria-hidden className="size-4" />,
        success: <Check aria-hidden className="size-4 text-success-fg" />,
        error: <CircleAlert aria-hidden className="size-4 text-danger-fg" />,
      }}
      toastOptions={{
        unstyled: true,
        closeButtonAriaLabel: "Dismiss",
        classNames: {
          toast:
            "flex w-full items-center gap-2 rounded-md border border-border-default bg-canvas px-4 py-3 text-[15px] leading-[22px] text-fg-default shadow-overlay md:w-auto md:max-w-[400px] lg:text-sm lg:leading-5 dark:bg-canvas-subtle",
          // Drawn first by the library, shown last.
          closeButton:
            "order-last ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover pointer-coarse:-my-3 pointer-coarse:size-11",
          actionButton:
            "ml-auto flex min-h-7 min-w-11 shrink-0 items-center justify-center rounded-md px-2 font-medium text-link hover:bg-control-hover pointer-coarse:-my-3 pointer-coarse:min-h-11",
        },
      }}
    />
  );
}

// An error toast stays until it's dismissed, whoever raises it.
const raiseError = toast.error;
toast.error = (message, options) =>
  raiseError(message, { duration: Infinity, closeButton: true, ...options });
