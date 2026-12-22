/**
 * Plain data as text that's the same whatever order its keys are in: the
 * database gives a saved object's keys back in an order of its own.
 */
export const plainText = (value: unknown) =>
  JSON.stringify(value, (_key, part: unknown) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

export const samePlain = (a: unknown, b: unknown) =>
  plainText(a) === plainText(b);
