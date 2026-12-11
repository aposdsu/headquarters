"use client";

import { useEffect } from "react";

/** Registers public/sw.js, which shows the offline page when there's no connection. */
export function ServiceWorker({ version }: { version: string }) {
  useEffect(() => {
    // In development built files keep their addresses as they change, so a
    // saved copy would go stale.
    if (process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker
      ?.register(`/sw.js?v=${encodeURIComponent(version)}`, {
        updateViaCache: "none",
      })
      // No offline page is a smaller loss than an error on every page.
      .catch(() => {});
  }, [version]);
  return null;
}
