"use client";

import { useState, type ReactNode } from "react";
import { useHydrated } from "@/lib/use-media";

const CLASSES = {
  md: { wide: "hidden md:contents", narrow: "contents md:hidden" },
  lg: { wide: "hidden lg:contents", narrow: "contents lg:hidden" },
};
// Without scripts the rest of a cut layout never comes, so the wide one, which
// holds everything, shows on every screen.
const CUT = {
  md: {
    wide: "hidden md:contents noscript:contents",
    narrow: "contents md:hidden noscript:hidden",
  },
  lg: {
    wide: "hidden lg:contents noscript:contents",
    narrow: "contents lg:hidden noscript:hidden",
  },
};

/** How many rows a long list's other layout holds until the scripts run. */
export const FIRST_ROWS = 30;

/**
 * Draws the layout for the screen's width, from the first drawing on. The width
 * isn't known until the page's scripts run, so until then both layouts are drawn
 * and the styles show the one that fits; after that only that one is, and it
 * stays as the width changes, keeping what it holds.
 */
export function ByWidth({
  desktop,
  at = "lg",
  cut = false,
  reserve = 0,
  children,
}: {
  /** Whether the screen is at least as wide as `at`. */
  desktop: boolean;
  /** Where the two layouts part: at tablets (`md`) or desktop (`lg`). */
  at?: "md" | "lg";
  /**
   * The narrow layout is a long list: until the scripts run it is asked for its
   * first rows only, which keeps the page small.
   */
  cut?: boolean;
  /**
   * The height in pixels to hold for the rows left out, so a reload part way
   * down a long list still finds its place. Err on the tall side.
   */
  reserve?: number;
  /** `first`: draw only the list's first rows. */
  children: (desktop: boolean, first: boolean) => ReactNode;
}) {
  const hydrated = useHydrated();
  // The copy on screen when the scripts first run is the one kept: its key
  // never changes after, so what the member sees is never drawn anew.
  const [kept, setKept] = useState<boolean>();
  if (hydrated && kept === undefined) setKept(desktop);
  return (hydrated ? [kept ?? desktop] : [false, true]).map((copy) => {
    const layout = hydrated ? desktop : copy;
    return (
      <div
        key={String(copy)}
        className={
          hydrated
            ? "contents"
            : (cut ? CUT : CLASSES)[at][layout ? "wide" : "narrow"]
        }
      >
        {children(layout, cut && !hydrated && !layout)}
        {reserve > 0 && !hydrated && !layout && (
          <div aria-hidden style={{ height: reserve }} />
        )}
      </div>
    );
  });
}
