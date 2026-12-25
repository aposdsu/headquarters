import { keepReadsOf, unwrittenOf } from "./unwritten.ts";

export type Cursor = {
  readonly rowsWritten: number;
  readonly rowsRead: number;
};

const watching = new WeakMap<object, Cursor[]>();

/**
 * Counts a row as written by what's asked through this, for one that's written
 * later: a person's day and a chat's go by what each thing they do costs.
 */
export function chargeWrite(sql: object): void {
  watching.get(sql)?.push({ rowsWritten: 1, rowsRead: 0 });
}

/** The same database, keeping the cursor of each query for the rows it took. */
export const watched = (sql: SqlStorage, cursors: Cursor[]): SqlStorage => {
  const copy = {
    exec: (query: string, ...values: unknown[]) => {
      const cursor = sql.exec(query, ...values);
      cursors.push(cursor);
      return cursor;
    },
  } as SqlStorage;
  watching.set(copy, cursors);
  const unwritten = unwrittenOf(sql);
  if (unwritten) keepReadsOf(copy, unwritten);
  return copy;
};

/** The rows written by everything asked through these. */
export const rowsWritten = (cursors: readonly Cursor[]): number =>
  cursors.reduce((sum, one) => sum + one.rowsWritten, 0);

/** The rows read by everything asked through these. */
export const rowsRead = (cursors: readonly Cursor[]): number =>
  cursors.reduce((sum, one) => sum + one.rowsRead, 0);
