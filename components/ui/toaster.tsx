"use client";

import { CircleAlert, Check, X } from "lucide-react";
import { Toaster as Sonner } from "sonner";

// Toast (sonner): bottom of the screen on phones, above the tab
// bar; bottom right on tablet and desktop. Above a sticky action bar when the
// page has one (`data-action-bar`). 4 seconds; errors stay until dismissed.
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      duration={4000}
      offset={{
        right: 24,
        bottom: "calc(24px + var(--toast-bar-room, 0px))",
      }}
      mobileOffset={{
        bottom:
          "calc(56px + var(--toast-bar-room, 0px) + env(safe-area-inset-bottom))",
      }}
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
