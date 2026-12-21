"use client";

import { useEffect, useSyncExternalStore } from "react";

// A page whose way back is a record with a name of its own (an event's Close
// event page goes back to the event, by its name) tells the app bar that
// name, which the address alone can't give. So does one whose parent is a
// record its address doesn't name (a folder inside another), with where it is.

export type WayBack = { label: string; href?: string };

const ways = new Map<string, WayBack>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Names the way back from this address, and where it goes, while the page is open. */
export function useNameWayBack(
  pathname: string,
  label: string | undefined,
  href?: string,
) {
  useEffect(() => {
    if (!label) return;
    ways.set(pathname, { label, href });
    listeners.forEach((l) => l());
    return () => {
      ways.delete(pathname);
      listeners.forEach((l) => l());
    };
  }, [pathname, label, href]);
}

/** The way back a page at this address gave, if any. */
export function useWayBack(pathname: string): WayBack | undefined {
  return useSyncExternalStore(
    subscribe,
    () => ways.get(pathname),
    () => undefined,
  );
}
