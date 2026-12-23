"use client";

import { CircleAlert, Check, Info, X } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import { Toaster as Sonner, toast } from "sonner";

/** The focus ring, 2px wide, and 2px to spare. */
const RING_ROOM = 4;

// How much of the bottom of the screen the fixed bars (tab bar, action bar)
// take up. Measured, since a bar grows with the phone's text size and the safe
// area. The page's scrolling leaves that much room too, so a control reached
// with Tab stops above the bars, or above the window's edge, with room for its
// focus ring. While a toast shows below desktop width, the
// page also gets the toast's height plus 8px, so its last control can scroll
// clear of it.
function useBottomBars() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const measure = () => {
      const tops = [...document.querySelectorAll("[data-bottom-bar]")]
        .filter((bar) => getComputedStyle(bar).position === "fixed")
        .map((bar) => bar.getBoundingClientRect())
        .filter((box) => box.height > 0)
        .map((box) => window.innerHeight - box.top);
      const covered = Math.max(0, ...tops);
      setHeight(covered);
      document.documentElement.style.scrollPaddingBottom = `${covered + RING_ROOM}px`;
      const toast = document.querySelector<HTMLElement>(
        "[data-sonner-toast][data-front=true]",
      );
      document.body.style.paddingBottom =
        toast && window.matchMedia("(max-width: 1023px)").matches
          ? `${toast.offsetHeight + 8}px`
          : "";
    };
    measure();
    const changes = new MutationObserver(measure);
    changes.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    return () => {
      changes.disconnect();
      window.removeEventListener("resize", measure);
      document.body.style.paddingBottom = "";
      document.documentElement.style.scrollPaddingBottom = "";
    };
  }, []);
  return height;
}

// Sonner notes what had focus before a toast took it, and puts focus back there
// once it leaves the toast or the toast goes. After a click that closes a menu
// opened next. So a click on a toast leaves focus where it is, and only the
// keyboard moves it into one.
const keepFocus = (event: MouseEvent) => event.preventDefault();

// Toast (sonner): bottom of the screen on phones, 8px above the tab bar or
// action bar; bottom right on tablet and desktop. 4 seconds; errors stay until
// dismissed.
export function Toaster() {
  const bars = useBottomBars();
  return (
    <div className="contents" onMouseDownCapture={keepFocus}>
      <Sonner
        position="bottom-right"
        duration={4000}
        offset={bars ? { bottom: bars + 8, right: 24 } : 24}
        mobileOffset={{
          bottom: bars ? bars + 8 : "calc(8px + env(safe-area-inset-bottom))",
        }}
        icons={{
          close: <X aria-hidden className="size-4" />,
          success: <Check aria-hidden className="size-4 text-success-fg" />,
          error: <CircleAlert aria-hidden className="size-4 text-danger-fg" />,
          // Nothing was done, and nothing went wrong.
          info: <Info aria-hidden className="size-4 text-fg-muted" />,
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
    </div>
  );
}

// An error toast stays until it's dismissed, whoever raises it.
const raiseError = toast.error;
toast.error = (message, options) =>
  raiseError(message, { duration: Infinity, closeButton: true, ...options });
