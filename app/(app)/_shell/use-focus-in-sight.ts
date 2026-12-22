"use client";

import { useEffect } from "react";

/** Room for the focus ring. */
const RING = 4;

/** The box around a control that scrolls sideways, if there's one. */
function sidewaysScroller(control: Element) {
  for (let box = control.parentElement; box; box = box.parentElement)
    if (
      box.scrollWidth > box.clientWidth &&
      /auto|scroll/.test(getComputedStyle(box).overflowX)
    )
      return box;
  return null;
}

/** The column that stays in place while the control's own cell scrolls. */
function columnInPlace(cell: Element | null) {
  if (!cell?.parentElement) return null;
  const column = [...cell.parentElement.children].find(
    (c) => getComputedStyle(c).position === "sticky",
  );
  return column ?? null;
}

/**
 * Keeps a control in a table or row that scrolls sideways wholly in sight when
 * it's reached by keyboard. The browser stops scrolling once a small part of a
 * control shows, so a wide one can stay cut off at the edge, and it counts a
 * control behind a table's column of names as in view.
 */
export function useFocusInSight() {
  useEffect(() => {
    let frame = 0;
    function focused(e: FocusEvent) {
      cancelAnimationFrame(frame);
      const control = e.target;
      if (!(control instanceof HTMLElement)) return;
      if (!control.matches(":focus-visible")) return;
      // The browser scrolls to the control after this event.
      frame = requestAnimationFrame(() => {
        const box = sidewaysScroller(control);
        if (!box) return;
        const cell = control.closest("th, td");
        const column = columnInPlace(cell);
        // A control in that column is always in sight.
        if (column && column === cell) return;
        const edge = box.getBoundingClientRect().left + box.clientLeft;
        const start = column ? column.getBoundingClientRect().right : edge;
        const end = edge + box.clientWidth;
        const at = control.getBoundingClientRect();
        // One wider than the room shows its start.
        const left =
          at.left < start
            ? at.left - start - RING
            : Math.min(at.right - end + RING, at.left - start - RING);
        if (at.left < start || at.right > end)
          box.scrollBy({ left, behavior: "instant" });
      });
    }
    document.addEventListener("focusin", focused);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", focused);
    };
  }, []);
}
