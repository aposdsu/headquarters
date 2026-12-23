/**
 * The one way anything is logged. What's wrong is told by where it happened and
 * the error's type, never its message: a message can hold what was being
 * handled, and nothing anyone wrote, no name, token or address belongs in a log.
 */
export function logFailure(where: string, error: unknown): void {
  const { name, stack } = error instanceof Error ? error : new Error();
  console.error({
    where,
    error: name,
    at: (stack ?? "")
      .split("\n")
      .filter((line) => /^\s+at /.test(line))
      .map((line) => line.trim()),
  });
}
