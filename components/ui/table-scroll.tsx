"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * The box a table scrolls sideways in, with its right edge shaded while there
 * are more columns past it. `TextCell` sizes its columns by this box. A border
 * with round corners goes on an `overflow-hidden` box around it, which clips the
 * shade and shows the focus ring.
 */
export function TableScroll({
  label,
  children,
}: {
  /** Names the box and lets the keyboard scroll it, for a table without controls. */
  label?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  // Before the first paint, so a page opened from another never shows both.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () =>
      setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    // Tried with its words wrapped first, in columns of up to 128px and then as
    // narrow as their longest word. Only a table that's too wide even so gives
    // them the room to be read on fewer lines, since it scrolls anyway.
    const fit = () => {
      const left = el.scrollLeft;
      for (const text of ["wrapped", "narrow", "roomy"]) {
        el.dataset.text = text;
        if (el.scrollWidth <= el.clientWidth + 1) break;
      }
      el.scrollLeft = left;
      look();
    };
    // Rows and columns come and go, which changes the table's width. It's
    // measured in the next frame, as changing it inside an observer would set
    // that off again.
    let frame = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    fit();
    resized.observe(el);
    for (const table of el.children) resized.observe(table);
    el.addEventListener("scroll", look, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      el.removeEventListener("scroll", look);
    };
  }, []);
  return (
    // Its sticky column stays under a row that sticks to the page above it.
    <div className="relative isolate">
      <div
        ref={box}
        {...(label && { role: "region", "aria-label": label, tabIndex: 0 })}
        className="group/table @container overflow-x-auto"
      >
        {children}
      </div>
      {more && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 z-20 w-6 bg-linear-to-l from-(--scroll-fade) to-transparent"
        />
      )}
    </div>
  );
}
