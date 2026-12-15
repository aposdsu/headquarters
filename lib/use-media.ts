"use client";

import { useSyncExternalStore } from "react";

/** DESIGN.md › Breakpoints: tablets from 768px, desktop from 1024px. */
export const TABLET_UP = "(min-width: 768px)";
export const DESKTOP = "(min-width: 1024px)";

/**
 * Whether the media query matches, kept up to date. The server and the first
 * render in the browser use `serverDefault`, so hydration matches.
 */
export function useMedia(query: string, serverDefault = true): boolean {
  return useSyncExternalStore(
    (change) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", change);
      return () => list.removeEventListener("change", change);
    },
    () => window.matchMedia(query).matches,
    () => serverDefault,
  );
}

const noSubscription = () => () => {};

/** False on the server and without JavaScript; true once the page runs. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}
