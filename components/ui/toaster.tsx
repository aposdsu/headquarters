"use client";

import { CircleAlert, Check, Info, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as Press,
  type RefObject,
} from "react";
import { Toaster as Sonner, toast } from "sonner";
import { appBarHeight } from "@/lib/app-bar";
import { dismissError, raiseError } from "@/lib/dialog-errors";
import { FRONT_TOAST, GAP, isBelowDesktop, useToastRoom } from "./toast-room";
import { notePresses } from "./undo";

/** The focus ring, 2px wide, and 2px to spare. */
const RING_ROOM = 4;

// How much of the bottom of the screen the fixed bars (tab bar, action bar)
// take up, and how much of the top the app bar does. Measured, since a bar
// grows with the phone's text size and the safe area. The page's scrolling
// leaves that much room too, so a control reached with Tab stops clear of the
// bars, or above the window's edge, with room for its focus ring. While a toast
// shows below desktop width, the page also gets the toast's height plus 8px, so
// its last control can scroll clear of it, and an open dialog makes room for it.
function useBottomBars() {
  const [height, setHeight] = useState(0);
  const { above, makeRoom, giveBack } = useToastRoom();
  useEffect(() => {
    // A bar changes height without the page's elements changing when the text
    // size does.
    const sizes = new ResizeObserver(() => measure());
    const watched = new WeakSet<Element>();
    const measure = () => {
      for (const bar of document.querySelectorAll(
        "[data-app-bar], [data-bottom-bar], [role=dialog]",
      )) {
        if (watched.has(bar)) continue;
        watched.add(bar);
        sizes.observe(bar);
      }
      const tops = [
        ...document.querySelectorAll<HTMLElement>("[data-bottom-bar]"),
      ]
        .filter((bar) => {
          if (bar.closest("[data-messages-window]")) return false;
          const { position, visibility } = getComputedStyle(bar);
          // Or the box of a chat, which fills the screen without being fixed.
          const covers =
            position === "fixed" || bar.dataset.bottomBar === "in-page";
          return covers && visibility !== "hidden";
        })
        .map((bar) => bar.getBoundingClientRect())
        .filter((box) => box.height > 0)
        .map((box) => window.innerHeight - box.top);
      // Messages' bar on desktop, or its window. A toast goes over either, and
      // scrolling leaves room for the bar only: a window is there because
      // someone opened it, and covers one corner.
      const corner = document.querySelector<HTMLElement>(
        "[data-messages-corner]",
      );
      const cornerHeight = corner?.getBoundingClientRect().height ?? 0;
      if (corner?.dataset.messagesCorner === "bar") tops.push(cornerHeight);
      const covered = Math.max(0, ...tops);
      const bars = Math.max(covered, cornerHeight);
      setHeight(bars);
      // In place of the app bar's height that the styles start with.
      const over = appBarHeight();
      const root = document.documentElement.style;
      if (over) root.setProperty("--app-bar", `${over}px`);
      else root.removeProperty("--app-bar");
      document.documentElement.style.scrollPaddingBottom = `${covered + RING_ROOM}px`;
      const toast = document.querySelector<HTMLElement>(FRONT_TOAST);
      document.body.style.paddingBottom =
        toast && isBelowDesktop() ? `${toast.offsetHeight + GAP}px` : "";
      makeRoom(toast, bars);
    };
    measure();
    const changes = new MutationObserver(measure);
    // A bar's words can change in place too, as when a back link gets its name.
    changes.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
      // A dialog that starts closing is out of the way.
      attributeFilter: ["data-state"],
    });
    window.addEventListener("resize", measure);
    return () => {
      changes.disconnect();
      sizes.disconnect();
      window.removeEventListener("resize", measure);
      document.body.style.paddingBottom = "";
      document.documentElement.style.scrollPaddingBottom = "";
      document.documentElement.style.removeProperty("--app-bar");
      giveBack();
    };
  }, [makeRoom, giveBack]);
  return { bars: height, above };
}

const DIALOG = "[role=dialog], [role=alertdialog]";
/** How soon a toast follows the dialog it's about. */
const JUST_CLOSED_MS = 1000;
/**
 * How long the button is followed after that. What was saved comes in well
 * before, and an error toast stays up: someone reading on with a screen reader
 * presses and types nothing that says they've moved on.
 */
const FOLLOWED_MS = 5000;

/** Whether scrolling the page moves it: not in a fixed box, or one that scrolls by itself. */
function movesWithPage(control: Element) {
  for (let box: Element | null = control; box; box = box.parentElement) {
    if (box === document.body) return true;
    const { position, overflowY } = getComputedStyle(box);
    if (position === "fixed") return false;
    if (/auto|scroll/.test(overflowY) && box.scrollHeight > box.clientHeight)
      return false;
  }
  return false;
}

// Below desktop width, a toast can come up over the button that opened a dialog,
// which gets the focus back as the dialog closes and is the one most likely to
// be pressed next. So the page scrolls just enough to leave it above the toast.
// Only then: a toast about something else never moves what's being read or
// typed. Checked when a toast shows and when the focus comes back, since either
// can be first, and again when the page's height changes in the next seconds
// while that toast is up: what was just saved often comes in after it, and moves
// the button. Once they press, type or scroll, the page is theirs.
function useOpenerAboveToast(area: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = area.current!;
    let frame = 0;
    let inDialog = false;
    let opener: { button: Element; at: number } | null = null;
    // The toast that came with the dialog closing.
    let itsToast: Element | null = null;
    const clear = () => {
      const toast = el.querySelector<HTMLElement>(FRONT_TOAST);
      const stack = toast?.closest("[data-sonner-toaster]");
      if (!toast || !stack || !opener || !isBelowDesktop()) return;
      const { button, at: cameBack } = opener;
      const since = performance.now() - cameBack;
      if (since <= JUST_CLOSED_MS) itsToast = toast;
      else if (itsToast !== toast || since > FOLLOWED_MS) return;
      // It would move from under a pointer pressing it.
      if (document.activeElement !== button || button.matches(":active"))
        return;
      if (!movesWithPage(button)) return;
      // Where the toast comes to rest: it's still sliding in.
      const top =
        window.innerHeight -
        parseFloat(getComputedStyle(stack).bottom) -
        toast.offsetHeight;
      const { left, right } = toast.getBoundingClientRect();
      const at = button.getBoundingClientRect();
      // Or behind the bar under it, where a longer list can push it.
      const isCovered =
        at.bottom + RING_ROOM > top &&
        at.top < window.innerHeight &&
        at.right > left &&
        at.left < right;
      const by = at.bottom + GAP - top;
      // One taller than the room above the toast stays where it is.
      if (!isCovered || at.top - by < appBarHeight() + RING_ROOM) return;
      window.scrollBy({
        top: by,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    };
    // By then the page has the room at its end that a toast gives it.
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(clear);
    };
    const focused = ({ target }: FocusEvent) => {
      if (!(target instanceof Element) || el.contains(target)) return;
      const wasInDialog = inDialog;
      inDialog = target.closest(DIALOG) !== null;
      const isOpener =
        wasInDialog && !inDialog && target.matches("button, a, [role=button]");
      opener = isOpener ? { button: target, at: performance.now() } : null;
      itsToast = null;
      if (opener) soon();
    };
    const tookOver = () => {
      opener = null;
    };
    const TAKING_OVER = ["pointerdown", "keydown", "wheel", "touchmove"];
    const shown = new MutationObserver((changes) => {
      const isToast = (node: Node) =>
        node instanceof Element &&
        (node.matches("[data-sonner-toast]") ||
          node.querySelector("[data-sonner-toast]"));
      if (changes.some((c) => [...c.addedNodes].some(isToast))) soon();
    });
    shown.observe(el, { childList: true, subtree: true });
    const resized = new ResizeObserver(() => {
      if (opener && itsToast) soon();
    });
    resized.observe(document.body);
    document.addEventListener("focusin", focused);
    for (const type of TAKING_OVER)
      document.addEventListener(type, tookOver, {
        capture: true,
        passive: true,
      });
    return () => {
      cancelAnimationFrame(frame);
      shown.disconnect();
      resized.disconnect();
      document.removeEventListener("focusin", focused);
      for (const type of TAKING_OVER)
        document.removeEventListener(type, tookOver, { capture: true });
    };
  }, [area]);
}

// Sonner notes what had focus before a toast took it, and puts focus back there
// once it leaves the toast or the toast goes. After a click that closes a menu
// opened next. So a click on a toast leaves focus where it is, and only the
// keyboard moves it into one.
const keepFocus = (event: Press) => event.preventDefault();

// The library opens a stack, and stops its toasts from leaving, only while a
// pointer is over it. The keyboard needs both too, so focus coming in or going
// is passed on as a pointer doing the same. Alt+T goes to the newest toast's
// button, and Escape or the toast going puts focus back where it was.
function useKeyboard() {
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = area.current!;
    let inside = false;
    const stack = () => el.querySelector("[data-sonner-toaster]");
    const act = (as: "mousemove" | "mouseout") =>
      stack()?.dispatchEvent(new MouseEvent(as, { bubbles: true }));
    // On every toast it reaches, so one Escape closed opens again.
    const entered = () => {
      inside = true;
      act("mousemove");
    };
    const check = () => {
      if (!inside) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && el.contains(focused)) {
        // Its button was pressed, and it's on its way out. The library puts
        // focus back only with the last toast, so with others still up it
        // would be lost. Leaving first puts it back where it was.
        if (focused.closest("[data-removed=true]")) focused.blur();
        return;
      }
      inside = false;
      // A pointer still resting on the stack keeps it open.
      if (!stack()?.matches(":hover")) act("mouseout");
    };
    // A real pointer leaving closes the stack, though the keyboard is still in it.
    const pointerLeft = () => {
      if (inside) act("mousemove");
    };
    // Focus is nowhere for a moment on its way from one toast to the next.
    const left = () => setTimeout(check);
    // A toast that goes with the focus in it doesn't say the focus left.
    const changes = new MutationObserver(check);
    changes.observe(el, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-removed"],
    });
    // Enter held on a toast's button, which goes with its toast. Focus is back
    // on the page by the time the key repeats, and would press what's there.
    let heldHere = false;
    const pressed = (e: KeyboardEvent) => {
      const focused = document.activeElement;
      const here = focused instanceof HTMLElement && el.contains(focused);
      if (e.key === "Enter") {
        if (!e.repeat) heldHere = here;
        else if (heldHere) e.preventDefault();
      }
      if (here && e.key === "Escape") {
        // Only the toasts' Escape, so a menu or dialog behind them stays.
        e.stopPropagation();
        focused.blur();
      }
      // By where the key is too: on a Mac it types another character with
      // Option. By its letter, for keyboards that have T somewhere else.
      if (!e.altKey || (e.code !== "KeyT" && e.key.toLowerCase() !== "t"))
        return;
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      const button = [
        ...el.querySelectorAll<HTMLElement>(
          "[data-sonner-toast][data-visible=true][data-removed=false]",
        ),
      ]
        .map(
          (t) =>
            t.querySelector<HTMLElement>("[data-action]") ??
            t.querySelector<HTMLElement>("[data-close-button]"),
        )
        .find(Boolean);
      if (!button) return;
      e.preventDefault();
      // Behind another toast it's hidden until the stack opens, which focus
      // does, and what's hidden can't take focus.
      button.style.visibility = "visible";
      button.addEventListener(
        "blur",
        () => button.style.removeProperty("visibility"),
        { once: true },
      );
      button.focus();
    };
    const stopNoting = notePresses();
    window.addEventListener("keydown", pressed, true);
    el.addEventListener("focusin", entered);
    el.addEventListener("focusout", left);
    el.addEventListener("mouseleave", pointerLeft);
    return () => {
      changes.disconnect();
      stopNoting();
      window.removeEventListener("keydown", pressed, true);
      el.removeEventListener("focusin", entered);
      el.removeEventListener("focusout", left);
      el.removeEventListener("mouseleave", pointerLeft);
    };
  }, []);
  return area;
}

/** Alt+T is handled above: the library's own only opens the stack. */
const NO_HOTKEY: string[] = [];

// Toast (sonner): bottom of the screen on phones, 8px above the tab bar or
// action bar, or above an open sheet; bottom right on tablet and desktop. 4
// seconds; errors stay until dismissed.
export function Toaster() {
  const { bars, above } = useBottomBars();
  // Over a sheet from the bottom of the screen, or the bars.
  const under = above || bars;
  const area = useKeyboard();
  useOpenerAboveToast(area);
  return (
    <div ref={area} className="contents" onMouseDownCapture={keepFocus}>
      <Sonner
        position="bottom-right"
        hotkey={NO_HOTKEY}
        customAriaLabel="Notifications Alt+T"
        duration={4000}
        offset={under ? { bottom: under + GAP, right: 24 } : 24}
        mobileOffset={{
          bottom: under
            ? under + GAP
            : "calc(8px + env(safe-area-inset-bottom))",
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
            // In a stack, a toast behind the front one shows only its edge, so
            // its buttons wait until the stack opens or it comes to the front.
            toast:
              "[&[data-front=false][data-expanded=false]>button]:invisible flex w-full items-center gap-2 rounded-md border border-border-default bg-canvas px-4 py-3 text-[0.9375rem] leading-5.5 text-fg-default shadow-overlay md:w-auto md:max-w-[400px] lg:text-sm lg:leading-5 dark:bg-canvas-subtle",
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

// An error toast stays until it's dismissed, whoever raises it. One raised while
// a dialog is open shows in that instead.
const { error: errorToast, dismiss: dismissToast } = toast;
toast.error = (message, options) =>
  raiseError(
    message,
    { duration: Infinity, closeButton: true, ...options },
    errorToast,
  );
toast.dismiss = (id) => {
  if (id !== undefined) dismissError(id);
  return dismissToast(id);
};
