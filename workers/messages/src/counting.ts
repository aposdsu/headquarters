export type Cursor = {
  readonly rowsWritten: number;
  readonly rowsRead: number;
};

/** The same database, keeping the cursor of each query for the rows it took. */
export const watched = (sql: SqlStorage, cursors: Cursor[]): SqlStorage =>
  ({
    exec: (query: string, ...values: unknown[]) => {
      const cursor = sql.exec(query, ...values);
      cursors.push(cursor);
      return cursor;
    },
  }) as SqlStorage;

/** The rows written by everything asked through these. */
export const rowsWritten = (cursors: readonly Cursor[]): number =>
  cursors.reduce((sum, one) => sum + one.rowsWritten, 0);

/** The rows read by everything asked through these. */
export const rowsRead = (cursors: readonly Cursor[]): number =>
  cursors.reduce((sum, one) => sum + one.rowsRead, 0);
