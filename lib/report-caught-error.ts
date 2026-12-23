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

/** What a request that never got through says, word for word: Chrome, Firefox, then Safari. */
const NOT_REACHED =
  /^(Failed to fetch( \([^()]*\))?|network error|NetworkError when attempting to fetch resource\.|Load failed( \([^()]*\))?|The network connection was lost\.|The Internet connection appears to be offline\.)$/;

/**
 * Whether the page failed because HQ couldn't be reached. Anything else is a
 * fault of HQ's own, and checking the connection won't help. That includes a
 * file of HQ's that didn't load while online: a new version has replaced it,
 * and reloading gets it.
 */
export function isLostConnection(error: unknown): boolean {
  if (isFromServer(error)) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (!(error instanceof Error)) return false;
  return (
    error.name === "TimeoutError" ||
    (error instanceof TypeError && NOT_REACHED.test(error.message))
  );
}
