import { useTransition } from "react";
import { toast } from "sonner";
import { failedText } from "./failed-words.ts";
import { within15s } from "./within-15s.ts";

type Answer = { ok: boolean };

/** How one call to an action is told to the member. */
type CallOptions<T> = {
  /** What couldn't be done, as a sentence: "Couldn't save the report." Nothing is said without it. */
  failed?: string;
  /** Say `failed` too when the action answers that it refused. */
  toastRefusal?: boolean;
  /** A request the member didn't make, so a signed-out answer doesn't ask them to sign in. */
  background?: boolean;
  /** A request that doesn't save the form, so what was typed stays unsaved. */
  read?: boolean;
  /** Uses the answer; an error it throws counts as the call failing. */
  after?: (answer: T) => void;
};

/**
 * Waits up to 15 seconds for an action and gives back its answer. When the
 * request fails or is too slow, it says `failed` in a toast, with "Try again."
 * or to check the connection, and gives back null. The same goes for an error
 * thrown by `after`. A refusal is an answer: the
 * caller reads it, and it's said only with `toastRefusal`.
 */
export async function callAction<T extends Answer>(
  action: Promise<T>,
  { failed, toastRefusal, after, ...kind }: CallOptions<T>,
): Promise<T | null> {
  let answer: T;
  try {
    answer = await within15s(action, kind);
    after?.(answer);
  } catch (error) {
    if (failed) toast.error(failedText(error, failed));
    return null;
  }
  if (!answer.ok && toastRefusal && failed) {
    toast.error(failedText(null, failed));
  }
  return answer;
}

/** The first sentence an action refused with, or null when it answered another way. */
export function refusedWords(
  answer: (Answer & Record<string, unknown>) | null,
): string | null {
  if (!answer || answer.ok || answer.error !== "invalid-input") return null;
  const fields = answer.fieldErrors as Record<string, string[]>;
  return Object.values(fields)[0]?.[0] ?? null;
}

/**
 * Calls a Server Action from the browser: `pending` while `start` runs its
 * callback, and `call` for each action it makes, with the 15-second limit
 * and the failure toast in one place.
 */
export function useActionCall() {
  const [pending, start] = useTransition();
  return { pending, start, call: callAction };
}
