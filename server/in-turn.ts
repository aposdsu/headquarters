/**
 * Maps one item after another, awaiting each before starting the next. For
 * work that asks the database something: a transaction has a single
 * connection, and `Promise.all` over its queries asks for several at once.
 */
export async function mapInTurn<T, R>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  const results: R[] = [];
  for (const [index, item] of items.entries()) {
    results.push(await fn(item, index));
  }
  return results;
}
