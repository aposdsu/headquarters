import { createErrorClient } from "./errors.ts";
import { logError } from "./log.ts";

// A home block that can't load catches the error itself, so the rest of Home
// still works. Caught errors never reach Next's error hook, so they're
// reported from here.

/** Errors already sent: two blocks can share one load, and its failure. */
const reported = new WeakSet<object>();

/** Sends a home block's load error to error tracking, once. */
export function reportBlockError(error: unknown): void {
  if (typeof error === "object" && error !== null) {
    if (reported.has(error)) return;
    reported.add(error);
  }
  logError("A home block couldn't load", error);
  createErrorClient(process.env).captureException(error, {
    properties: { route: "/" },
  });
}
