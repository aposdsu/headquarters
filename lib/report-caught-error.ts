"use client";

import { useEffect } from "react";

/**
 * Reports an error that an error page caught in the browser, once. Next.js
 * hands errors to the browser's own error event, where error tracking listens,
 * only when no error page of ours caught them. One from the server has a
 * digest, and the server already reported it.
 */
export function useReportCaughtError(error: unknown) {
  useEffect(() => {
    if (error instanceof Error && "digest" in error) return;
    window.reportError(error);
  }, [error]);
}
