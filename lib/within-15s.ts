import { reportAnswer, type RequestKind } from "./signed-out.ts";

/** What `within15s` rejects with when 15 seconds pass. */
export class TimedOut extends Error {
  constructor() {
    super("Timed out.");
  }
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
