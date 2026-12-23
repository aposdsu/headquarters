import { RELOAD_TO_SEE } from "../../lib/event-changes.ts";
import { InvalidInput } from "./define.ts";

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
  if (!loaded) return;
  const at = (from: object, key: string) =>
    JSON.stringify((from as Record<string, unknown>)[key]);
  const clashes = Object.keys(loaded).some(
    (key) =>
      at(loaded, key) !== undefined &&
      at(now, key) !== at(loaded, key) &&
      at(now, key) !== at(sent, key),
  );
  if (clashes) throw new InvalidInput("", RELOAD_TO_SEE);
}
