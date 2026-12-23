import { useSyncExternalStore } from "react";

// On phones the announcement banner folds away once the member scrolls or
// swipes the calendar, which takes its height. It's back on the next page.

let folded = false;
const listeners = new Set<() => void>();

export function foldBanner(fold: boolean) {
  if (folded === fold) return;
  folded = fold;
  for (const listener of listeners) listener();
}

export const useBannerFolded = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => folded,
    () => false,
  );
