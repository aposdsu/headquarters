"use client";

import { useEffect, useSyncExternalStore } from "react";

// A page whose way back is a record with a name of its own (an event's Close
// event page goes back to the event, by its name) tells the app bar that
// name, which the address alone can't give.

const names = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Names the way back from this address while the page is open. */
export function useNameWayBack(pathname: string, label: string | undefined) {
  useEffect(() => {
    if (!label) return;
    names.set(pathname, label);
    listeners.forEach((l) => l());
    return () => {
      names.delete(pathname);
      listeners.forEach((l) => l());
    };
  }, [pathname, label]);
}

/** The way back's name a page at this address gave, if any. */
export function useWayBackName(pathname: string): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => names.get(pathname),
    () => undefined,
  );
}
