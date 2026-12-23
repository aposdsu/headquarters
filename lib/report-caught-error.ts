"use client";

import { useEffect } from "react";

/** Whether the error happened on the server: Next.js puts a digest on those only. */
const isFromServer = (error: unknown) =>
  error instanceof Error && "digest" in error;

/**
 * Reports an error that an error page caught in the browser, once. Next.js
 * hands errors to the browser's own error event, where error tracking listens,
 * only when no error page of ours caught them. The server already reported its
 * own.
 */
export function useReportCaughtError(error: unknown) {
  useEffect(() => {
    if (!isFromServer(error)) window.reportError(error);
  }, [error]);
}

/**
 * Whether the page failed because HQ couldn't be reached. Anything else is a
 * fault of HQ's own, and checking the connection won't help.
 */
export function isLostConnection(error: unknown): boolean {
  if (isFromServer(error)) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (!(error instanceof Error)) return false;
  return (
    error.name === "ChunkLoadError" ||
    error.name === "TimeoutError" ||
    // What fetch throws, in each browser's words.
    (error instanceof TypeError &&
      /fetch|network|load failed/i.test(error.message))
  );
}
