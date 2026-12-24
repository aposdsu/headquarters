import { within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { Changed } from "./service";

// What HQ's actions answer, as the Messages screens take it.

/**
 * What an action answers, or null when it fails or takes over 15 seconds, so
 * nothing on the page waits for good. Every call to HQ goes through this or has
 * a limit of its own.
 */
export const answered = <T>(
  action: Promise<ActionResult<T>>,
): Promise<ActionResult<T> | null> => within15s(action).catch(() => null);

/** Why an action said no, in its own words, or null for one with none to show. */
export function wordsOf(result: ActionResult<unknown> | null): string | null {
  if (!result || result.ok || result.error !== "invalid-input") return null;
  return Object.values(result.fieldErrors)[0]?.[0] ?? null;
}

/** What to tell the page about a change that wasn't saved. */
export const notSaved = (
  result: ActionResult<unknown> | null,
): Extract<Changed, { ok: false }> =>
  result
    ? { ok: false, words: wordsOf(result) }
    : { ok: false, words: null, unanswered: true };

/** How a change went. */
export async function changed(
  action: Promise<ActionResult<unknown>>,
): Promise<Changed> {
  const result = await answered(action);
  return result?.ok ? { ok: true } : notSaved(result);
}
