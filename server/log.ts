// The one way HQ's server writes an error to its log, and the cleaning that
// error reports share. An error's message, its stack and what's attached to it
// can hold what a failed database query was given (a name, an email), so what's
// written is made here from the parts that can't: the message without its
// values, where it happened, and the database's own names for what went wrong.

/** The parts of a database error that name HQ's tables, never what's in them. */
const DATABASE_PARTS = [
  "code",
  "constraint",
  "table",
  "column",
  "digest",
] as const;

/**
 * A message without the values in it. Drizzle writes a query's after
 * "params:", to the end; Postgres quotes a value it can't read after a colon.
 */
export function withoutValues(message: string): string {
  return message
    .split("\nparams:")[0]!
    .replace(/: "[\s\S]*"/g, ': "…"')
    .replace(/value "[\s\S]*" is out of range/g, 'value "…" is out of range');
}

/** How many causes are followed, since two errors can each name the other. */
const MAX_CAUSES = 5;

/** An error as the log shows it, with what caused it. */
export function describeError(error: unknown, causes = MAX_CAUSES): string {
  if (typeof error === "string") return withoutValues(error);
  if (!(error instanceof Error)) return `A thrown ${typeof error}`;
  const parts = DATABASE_PARTS.flatMap((part) => {
    const value = (error as unknown as Record<string, unknown>)[part];
    return typeof value === "string" ? [`${part}: ${value}`] : [];
  });
  // The stack starts with the message, and a line of a value could look like
  // one of the stack's own, so the message is taken out first.
  const { stack = "", message } = error;
  const places = (
    stack.includes(message) ? stack.replace(message, () => "") : ""
  )
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
  return [
    `${error.name}: ${withoutValues(message)}`,
    ...parts.map((part) => `    ${part}`),
    ...places,
    ...(error.cause === undefined || causes === 0
      ? []
      : [`Caused by ${describeError(error.cause, causes - 1)}`]),
  ].join("\n");
}

/** Writes an error to the server's log, after what HQ was doing. */
export function logError(what: string, error: unknown): void {
  console.error(`${what}: ${describeError(error)}`);
}

/** Writes a line that names no one, about a failure whose details are kept elsewhere. */
export function logLine(line: string): void {
  console.error(line);
}

/**
 * Cleans what Next.js and the packages log themselves, such as an error no code
 * caught: every error they pass to the console is written as `logError` writes
 * it. Run once as the server starts.
 */
export function cleanConsole(
  target: Pick<Console, "error" | "warn" | "log"> = console,
): void {
  for (const method of ["error", "warn", "log"] as const) {
    const write = target[method].bind(target);
    target[method] = (...args: unknown[]) =>
      write(...args.map((a) => (a instanceof Error ? describeError(a) : a)));
  }
}
