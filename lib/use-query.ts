"use client";

import { useSyncExternalStore } from "react";

const noChange = () => () => {};

/**
 * The address's query on a page built once at deploy: null while the page is
 * built and on its first paint, then the real query, without a mismatch.
 */
export function useQuery(): URLSearchParams | null {
  const search = useSyncExternalStore(
    noChange,
    () => window.location.search,
    () => null,
  );
  return search === null ? null : new URLSearchParams(search);
}
