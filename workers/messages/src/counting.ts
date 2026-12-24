type Cursor = { readonly rowsWritten: number };

/** The same database, keeping the cursor of each query for its rows written. */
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
