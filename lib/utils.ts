import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { reportAnswer, type RequestKind } from "./signed-out";

/** Joins class names, later Tailwind classes winning (shadcn/ui's helper). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** What `within15s` rejects with when 15 seconds pass. */
class TimedOut extends Error {
  constructor() {
    super("Timed out.");
  }
}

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

/**
 * Rejects after 15 seconds, so a request a person waits on ends in the
 * failed state. When the answer is that nobody is signed in, the page asks
 * them to sign in again, unless it's a `background` request the member didn't
 * make. A `read` doesn't save the form, such as the check before "Are you
 * sure?" or an image's upload, so what was typed is still unsaved after it.
 */
export function within15s<T>(
  request: Promise<T>,
  { background = false, ...kind }: { background?: boolean } & RequestKind = {},
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimedOut()), 15_000);
  });
  return Promise.race([request, late])
    .finally(() => clearTimeout(timer))
    .then((answer) => {
      if (!background) reportAnswer(answer, kind);
      return answer;
    });
}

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

/** What a failed save says: what couldn't be done, and what to try. */
export function couldnt(what: string, error: unknown) {
  return noAnswer(error)
    ? `Couldn't ${what}. Check your connection and try again.`
    : `Couldn't ${what}. Try again.`;
}
