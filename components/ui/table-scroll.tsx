"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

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
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () =>
      setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    // Rows and columns come and go, which changes the table's width.
    const resized = new ResizeObserver(look);
    resized.observe(el);
    for (const table of el.children) resized.observe(table);
    el.addEventListener("scroll", look, { passive: true });
    return () => {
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
        className="@container overflow-x-auto"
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
