"use client";

import type { ReactNode } from "react";
import { useHydrated } from "@/lib/use-media";

/**
 * Draws the layout for the screen's width, from the first drawing on. The width
 * isn't known until the page's scripts run, so until then both layouts are drawn
 * and the styles show the one that fits; after that only the one is.
 */
export function ByWidth({
  desktop,
  children,
}: {
  desktop: boolean;
  children: (desktop: boolean) => ReactNode;
}) {
  const hydrated = useHydrated();
  return [false, true]
    .filter((layout) => !hydrated || layout === desktop)
    .map((layout) => (
      <div
        key={String(layout)}
        className={
          hydrated
            ? "contents"
            : layout
              ? "hidden lg:contents"
              : "contents lg:hidden"
        }
      >
        {children(layout)}
      </div>
    ));
}
