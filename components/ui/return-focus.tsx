"use client";

import {
  useInsertionEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";

// Radix returns focus to a dialog's trigger. HQ opens most dialogs from state
// instead, so there is no trigger to go back to. This notes what had focus as
// a dialog opens and goes back there as it closes.

const DIALOG = "[role=dialog]";

/** What opened each dialog, for one opened from inside it as it closed. */
const openedFrom = new WeakMap<Element, HTMLElement[]>();

// Often nothing has focus by the time a dialog opens: a menu closed, or Safari,
// which doesn't focus a button that's clicked. So the control last used is
// followed as it changes.
let lastUsed: Element | null = null;
const remember = (target: Element) => {
  lastUsed = button(target);
};
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    ({ target }) => {
      if (target instanceof Element) remember(target);
    },
    true,
  );
  document.addEventListener(
    "click",
    ({ target }) => {
      const clicked =
        target instanceof Element && target.closest("a, button, [role=button]");
      if (clicked) remember(clicked);
    },
    true,
  );
}

/** What opens this: of two buttons, the one that's on the screen. */
function controls(id: string): Element | null {
  const all = [
    ...document.querySelectorAll(`[aria-controls~="${CSS.escape(id)}"]`),
  ];
  return all.find((one) => one.getClientRects().length > 0) ?? all[0] ?? null;
}

/** The element itself, or for one in a menu or list, the button that opened it. */
function button(element: Element): Element | null {
  const menu = element.closest("[role=menu], [role=listbox]");
  if (!menu) return element;
  const labelledBy = menu.getAttribute("aria-labelledby");
  return (
    (labelledBy && document.getElementById(labelledBy)) || controls(menu.id)
  );
}

/** What has focus, then the triggers of the popovers and sheets it's in. */
function openersNow(): HTMLElement[] {
  const openers: HTMLElement[] = [];
  const active = document.activeElement;
  let at: Element | null = null;
  if (active && active !== document.body) at = button(active);
  else at = lastUsed;
  while (at instanceof HTMLElement) {
    openers.push(at);
    const id: string | undefined = at.closest(DIALOG)?.id;
    const trigger: Element | null = id ? controls(id) : null;
    at = trigger && button(trigger);
  }
  return openers;
}

function focusOn(element: HTMLElement | null | undefined): boolean {
  // Without a scroll: someone using a mouse stays where they were.
  element?.focus({ preventScroll: true });
  return !!element && document.activeElement === element;
}

function focusFirstOf(openers: HTMLElement[]): boolean {
  return openers.some((opener) => {
    const dialog = opener.closest<HTMLElement>(DIALOG);
    if (opener.isConnected && dialog?.dataset.state !== "closed") {
      if (!focusOn(opener)) return false;
      moveOnIfRemoved(opener, openers);
      return true;
    }
    const before = dialog && openedFrom.get(dialog);
    return !!before && focusFirstOf(before);
  });
}

const nothingFocused = () =>
  !document.activeElement || document.activeElement === document.body;

/**
 * For a menu or popover, which goes back to its button once it has faded out.
 * By then a dialog it opened may have the focus, and taking it back would close
 * a calendar already open in there. So it goes back only when nothing has focus.
 */
export function returnFocusIfNone(own?: (event: Event) => void) {
  return (event: Event) => {
    own?.(event);
    if (!nothingFocused()) event.preventDefault();
  };
}

/** The dialog still open, or the page's title. */
function focusPage() {
  const open = document.querySelectorAll<HTMLElement>(
    `${DIALOG}[data-state=open]`,
  );
  if (open.length > 0) focusOn(open[open.length - 1]);
  else focusOn(document.querySelector<HTMLElement>("h1"));
}

/**
 * A deleted row often goes a moment after its dialog closes, taking the button
 * and the focus with it. Watches until the member moves on by themselves.
 */
function moveOnIfRemoved(opener: HTMLElement, openers: HTMLElement[]) {
  const dialog = opener.closest<HTMLElement>(DIALOG);
  const stop = () => {
    removed.disconnect();
    document.removeEventListener("focusin", movedOn);
    document.removeEventListener("pointerdown", stop);
  };
  // A menu that closes gives its button the focus again: that isn't them.
  const movedOn = ({ target }: FocusEvent) => {
    if (target !== opener) stop();
  };
  const removed = new MutationObserver(() => {
    if (opener.isConnected) return;
    stop();
    // The dialog it was in is closing, which puts the focus back itself.
    if (dialog && (!dialog.isConnected || dialog.dataset.state === "closed")) {
      return;
    }
    if (!nothingFocused()) return;
    if (!focusFirstOf(openers.filter((o) => o !== opener))) focusPage();
  });
  removed.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("focusin", movedOn);
  document.addEventListener("pointerdown", stop);
}

/**
 * For a control that goes once what it does is saved, called as it's pressed.
 * For a menu's item, that's the menu's button. If it goes while it has the
 * focus, focus moves to what opened the dialog it was in, or else to the
 * page's title.
 */
export function moveOnWhenGone() {
  const openers = openersNow();
  if (openers[0]) moveOnIfRemoved(openers[0], openers);
}

/**
 * Returns focus to what opened a dialog when it closes. Render `noteOpener`
 * inside the dialog's content and pass `onCloseAutoFocus` to it. A handler of
 * the dialog's own that prevents the default keeps focus where it put it.
 */
export function useReturnFocus(own?: (event: Event) => void) {
  const openers = useRef<HTMLElement[]>([]);
  return {
    noteOpener: <NoteOpener openersRef={openers} />,
    onCloseAutoFocus: (event: Event) => {
      own?.(event);
      if (event.defaultPrevented) return;
      // Nothing to go back to: a dialog's own trigger still gets focus.
      if (openers.current.length === 0) return;
      event.preventDefault();
      // Another dialog opened as this one closed, or focus was moved on purpose.
      if (!nothingFocused()) return;
      if (!focusFirstOf(openers.current)) focusPage();
    },
  };
}

function NoteOpener({ openersRef }: { openersRef: RefObject<HTMLElement[]> }) {
  // Before a field with autoFocus takes focus, which later effects are too late for.
  useInsertionEffect(() => {
    openersRef.current = openersNow();
  }, [openersRef]);
  const here = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const dialog = here.current?.closest(DIALOG);
    if (dialog) openedFrom.set(dialog, openersRef.current);
  }, [openersRef]);
  return <span ref={here} hidden />;
}
