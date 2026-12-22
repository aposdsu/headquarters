"use client";

import { useEffect } from "react";

/**
 * Keeps a table's control in sight when it's reached by keyboard. In a table
 * wider than the screen, the column of names stays in place while the others
 * scroll under it, and the browser counts a control behind it as in view. The
 * column is as wide as its names, so the table is scrolled by what's covered.
 */
export function useClearOfColumn() {
  useEffect(() => {
    let frame = 0;
    function focused(e: FocusEvent) {
      const control = e.target;
      if (!(control instanceof HTMLElement)) return;
      const cell = control.closest("th, td");
      if (!cell?.parentElement || !control.matches(":focus-visible")) return;
      const stays = (c: Element) => getComputedStyle(c).position === "sticky";
      cancelAnimationFrame(frame);
      // The browser scrolls to the control after this event.
      frame = requestAnimationFrame(() => {
        const column = [...cell.parentElement!.children].find(stays);
        if (!column || column === cell) return;
        const covered =
          column.getBoundingClientRect().right -
          control.getBoundingClientRect().left;
        if (covered <= 0) return;
        let box = cell.closest("table")?.parentElement;
        while (box && box.scrollLeft === 0) box = box.parentElement;
        // Room for the focus ring too.
        box?.scrollBy({ left: -(covered + 4), behavior: "instant" });
      });
    }
    document.addEventListener("focusin", focused);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", focused);
    };
  }, []);
}
