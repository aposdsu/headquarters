import { RELOAD_TO_SEE } from "../../lib/event-changes.ts";
import { InvalidInput } from "./define.ts";

/**
 * What someone else changed since the page showed it: the keys of `loaded`,
 * what it showed for each one sent, whose value now is neither that nor what
 * was sent.
 */
export function changedSince(
  sent: object,
  loaded: object,
  now: object,
): string[] {
  const at = (from: object, key: string) =>
    JSON.stringify((from as Record<string, unknown>)[key]);
  return Object.keys(loaded).filter(
    (key) =>
      at(loaded, key) !== undefined &&
      at(now, key) !== at(loaded, key) &&
      at(now, key) !== at(sent, key),
  );
}

/**
 * Refuses a change to a setting someone else changed since the page showed it:
 * `loaded` is what it showed for each one sent. A page opened before it sent
 * that saves as it did.
 */
export function refuseChangedSince(
  sent: object,
  loaded: object | undefined,
  now: object,
) {
  if (loaded && changedSince(sent, loaded, now).length) {
    throw new InvalidInput("", RELOAD_TO_SEE);
  }
}
