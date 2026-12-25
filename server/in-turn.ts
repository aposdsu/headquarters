import { PgTransaction } from "drizzle-orm/pg-core";
import type { Database } from "@/server/db/index.ts";

/**
 * A transaction has a single connection, which the pg library queues requests
 * on today and version 9 refuses to. The pool has many, and each query there
 * is a round trip to the database, so reads stay together. Asking through
 * these two keeps both true: given a transaction they go one after another,
 * given the pool they go at once.
 */
const inTurn = (db: Database) => db instanceof PgTransaction;

/** What `Promise.all` gives for these steps, started together or in turn. */
export async function allIn<const T extends readonly (() => unknown)[]>(
  db: Database,
  steps: T,
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  if (!inTurn(db)) {
    return (await Promise.all(steps.map((step) => step()))) as never;
  }
  const results: unknown[] = [];
  for (const step of steps) results.push(await step());
  return results as never;
}

/** What `Promise.all(items.map(fn))` gives, started together or in turn. */
export async function mapIn<T, R>(
  db: Database,
  items: readonly T[],
  fn: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  if (!inTurn(db)) {
    return Promise.all(items.map((item, index) => fn(item, index)));
  }
  const results: R[] = [];
  for (const [index, item] of items.entries()) {
    results.push(await fn(item, index));
  }
  return results;
}
