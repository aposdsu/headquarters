import { TimedOut, within15s } from "./within-15s.ts";

/**
 * Whether a request failed with no answer: offline, a dropped connection, or
 * 15 seconds passed. A server that answered with an error isn't one, so its
 * message shouldn't send anyone to check their connection.
 */
export function noAnswer(error: unknown) {
  // The browser's fetch fails with a TypeError when nothing came back.
  return error instanceof TimedOut || error instanceof TypeError;
}

/**
 * The failure message for a request that raised `error`: the sentence, then
 * "Try again." or, when nothing came back, to check the connection first.
 */
export function failedText(error: unknown, sentence: string) {
  return noAnswer(error)
    ? `${sentence} Check your connection and try again.`
    : `${sentence} Try again.`;
}

/** What a failed save says: what couldn't be done, and what to try. */
export const couldnt = (what: string, error: unknown) =>
  failedText(error, `Couldn't ${what}.`);

/** Whether an action succeeded within 15 seconds; a timeout or a dropped request is a failure. */
export function saved(
  action: Promise<{ ok: boolean }>,
  options?: { background?: boolean },
): Promise<boolean> {
  return within15s(action, options).then(
    (result) => result.ok,
    () => false,
  );
}

/** What a change someone else made first says, when nothing was saved. */
export const RELOAD_TO_SEE =
  "This has changed since you opened it. Reload the page to see it.";
