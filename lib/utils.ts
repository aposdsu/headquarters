import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { reportAnswer, type RequestKind } from "./signed-out";

/** Joins class names, later Tailwind classes winning (shadcn/ui's helper). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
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
    timer = setTimeout(() => reject(new Error("Timed out.")), 15_000);
  });
  return Promise.race([request, late])
    .finally(() => clearTimeout(timer))
    .then((answer) => {
      if (!background) reportAnswer(answer, kind);
      return answer;
    });
}

/**
 * Whether an action's error was thrown on the server: Next.js puts a digest on
 * those only, so a lost connection or a timeout isn't mistaken for one.
 */
export function failedOnServer(error: unknown): boolean {
  return error instanceof Error && "digest" in error;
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
