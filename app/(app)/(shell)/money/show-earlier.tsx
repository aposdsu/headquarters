"use client";

import { useState, type ReactNode } from "react";

/**
 * The History box's older terms, hidden until asked for: each "Show earlier"
 * adds the next term back, in place, and goes once none are left. Without
 * JavaScript there's no button to press, so every term shows.
 */
export function ShowEarlier({ terms }: { terms: ReactNode[][] }) {
  const [shown, setShown] = useState(0);
  return (
    <>
      {terms.map((rows, i) => (
        <li
          key={i}
          className={i < shown ? "contents" : "hidden noscript:contents"}
        >
          <ul className="contents [&>li]:border-t">{rows}</ul>
        </li>
      ))}
      {shown < terms.length && (
        <li className="border-t border-border-muted noscript:hidden">
          <button
            type="button"
            onClick={() => setShown(shown + 1)}
            className="flex min-h-11 w-full items-center px-4 text-link focus-inside hover:bg-control-hover"
          >
            Show earlier
          </button>
        </li>
      )}
    </>
  );
}
