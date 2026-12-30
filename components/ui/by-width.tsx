"use client";

import type { ReactNode } from "react";
import { useHydrated } from "@/lib/use-media";

const CLASSES = {
  md: { wide: "hidden md:contents", narrow: "contents md:hidden" },
  lg: { wide: "hidden lg:contents", narrow: "contents lg:hidden" },
};

/**
 * Draws the layout for the screen's width, from the first drawing on. The width
 * isn't known until the page's scripts run, so until then both layouts are drawn
 * and the styles show the one that fits; after that only the one is.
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
  return [false, true]
    .filter((layout) => !hydrated || layout === desktop)
    .map((layout) => (
      <div
        key={String(layout)}
        className={
          hydrated ? "contents" : CLASSES[at][layout ? "wide" : "narrow"]
        }
      >
        {children(layout)}
      </div>
    ));
}
