/**
 * The one way anything is logged. What's wrong is told by where it happened and
 * the error's type, never its message: a message can hold what was being
 * handled, and nothing anyone wrote, no name, token or address belongs in a log.
 * A stack starts with the message, and a line of that could look like one of the
 * stack's own, so it's taken out first.
 */
export function logFailure(where: string, error: unknown): void {
  const {
    name,
    message,
    stack = "",
  } = error instanceof Error ? error : new Error();
  const places = stack.includes(message) ? stack.replace(message, "") : "";
  console.error({
    where,
    error: name,
    at: places
      .split("\n")
      .filter((line) => /^\s+at /.test(line))
      .map((line) => line.trim()),
  });
}
