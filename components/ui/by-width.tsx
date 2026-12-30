"use client";

import { useState, type ReactNode } from "react";
import { useHydrated } from "@/lib/use-media";

const CLASSES = {
  md: { wide: "hidden md:contents", narrow: "contents md:hidden" },
  lg: { wide: "hidden lg:contents", narrow: "contents lg:hidden" },
};

/**
 * Draws the layout for the screen's width, from the first drawing on. The width
 * isn't known until the page's scripts run, so until then both layouts are drawn
 * and the styles show the one that fits; after that only that one is, and it
 * stays as the width changes, keeping what it holds.
 */
export function ByWidth({
  desktop,
  at = "lg",
  children,
}: {
  /** Whether the screen is at least as wide as `at`. */
  desktop: boolean;
  /** Where the two layouts part: at tablets (`md`) or desktop (`lg`). */
  at?: "md" | "lg";
  children: (desktop: boolean) => ReactNode;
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
          hydrated ? "contents" : CLASSES[at][layout ? "wide" : "narrow"]
        }
      >
        {children(layout)}
      </div>
    );
  });
}
