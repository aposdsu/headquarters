import { limitWords } from "./daily-limit.ts";
import { crashed, type Where } from "./measure.ts";

/**
 * The one way anything is logged. What's wrong is told by where it happened and
 * the error's type, never its message: a message can hold what was being
 * handled, and nothing anyone wrote, no name, token or address belongs in a log.
 * A stack starts with the message, and a line of that could look like one of the
 * stack's own, so it's taken out first. Only what looks like a limit of
 * Cloudflare's also says so, in Cloudflare's own words and no others.
 */
export function logFailure(where: Where, error: unknown): void {
  const {
    name,
    message,
    stack = "",
  } = error instanceof Error ? error : new Error();
  const says = limitWords(error);
  const places = stack.includes(message) ? stack.replace(message, "") : "";
  const at = places
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .map((line) => line.trim());
  console.error({ where, error: name, ...(says && { says }), at });
  crashed(where, name, at);
}
