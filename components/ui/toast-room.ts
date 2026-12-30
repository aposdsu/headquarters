import { useCallback, useRef, useState } from "react";

// Below desktop width, a toast showing while a dialog, sheet or drawer is open
// lies over none of it, so what's pressed next is never under it. It goes above
// a sheet from the bottom of the screen. Where there's no room for that, or
// beside a dialog in the middle or a full-height drawer, the dialog makes room:
// it reads `--toast-room`, the height to leave free.

/** Between a toast and a bar below it, or a control above it. */
export const GAP = 8;

/** A toast's distance from the bottom of the screen with no bar there. */
const AT_REST = 24;

export const FRONT_TOAST = "[data-sonner-toast][data-front=true]";

export const isBelowDesktop = () =>
  window.matchMedia("(max-width: 63.9375rem)").matches;

const ROOM = "--toast-room";

/** The dialog in front, but not a popover, which has its own place by what opened it. */
function openDialog() {
  return [
    ...document.querySelectorAll<HTMLElement>(
      ":is([role=dialog], [role=alertdialog]):not([data-state=closed])",
    ),
  ].findLast(
    (dialog) =>
      getComputedStyle(dialog).position === "fixed" &&
      !dialog.closest("[data-messages-window]"),
  );
}

export function useToastRoom() {
  /** The height of the sheet the toast goes above, or 0. */
  const [above, setAbove] = useState(0);
  // Kept until the dialog has closed, though the toast goes first: its buttons
  // would move from under a finger.
  const given = useRef<{ dialog: HTMLElement; room: number } | null>(null);

  const giveBack = useCallback(() => {
    given.current = null;
    document.documentElement.style.removeProperty(ROOM);
  }, []);

  /** `bars` is what the bars at the bottom of the screen take up. */
  const makeRoom = useCallback(
    (toast: HTMLElement | null, bars: number) => {
      const dialog = openDialog();
      if (
        given.current &&
        (!given.current.dialog.isConnected ||
          (dialog && dialog !== given.current.dialog) ||
          !isBelowDesktop())
      ) {
        giveBack();
      }
      if (!toast || !dialog || !isBelowDesktop()) return setAbove(0);
      const give = (room: number) => {
        if (room <= (given.current?.room ?? 0)) return;
        given.current = { dialog, room };
        document.documentElement.style.setProperty(ROOM, `${room}px`);
      };
      // Its offset leaves out how far it has still to slide in, and also the
      // `translate` that centres a dialog, which one at the bottom doesn't have.
      const isAtBottom =
        getComputedStyle(dialog).translate === "none" &&
        dialog.offsetTop + dialog.offsetHeight >= window.innerHeight - 1;
      const alongTheBottom =
        (bars ? bars + GAP : AT_REST) + toast.offsetHeight + GAP;
      if (isAtBottom && dialog.offsetTop > 0) {
        const room = toast.offsetHeight + 2 * GAP;
        if (dialog.offsetTop < room) give(room);
        return setAbove(dialog.offsetHeight);
      }
      setAbove(0);
      const box = dialog.getBoundingClientRect();
      const { left, right } = toast.getBoundingClientRect();
      const isClear =
        !isAtBottom &&
        (box.bottom <= window.innerHeight - alongTheBottom ||
          box.right <= left ||
          box.left >= right);
      if (!isClear) give(alongTheBottom);
    },
    [giveBack],
  );
  return { above, makeRoom, giveBack };
}
