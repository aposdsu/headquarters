/**
 * Changes to the object's tables, by name, in the order they run. A step only
 * adds (a table, a column with a default, an index), so the code before it still
 * works after going back to it. Never edit, rename or remove one that has run:
 * add another. A part's steps change its own tables and the shared ones, never
 * another part's, since either could come first.
 */
export type Steps = Record<string, string>;

export interface StepsOf {
  name: string;
  steps?: Steps;
}

/**
 * Runs every step that hasn't run on this object. Which have is kept by name
 * and not by a count: two parts built side by side would both take the next
 * number, and the second would never run.
 */
export function runSteps(
  storage: DurableObjectStorage,
  owners: readonly StepsOf[],
): void {
  const { sql } = storage;
  sql.exec(
    `CREATE TABLE IF NOT EXISTS steps (
      name TEXT PRIMARY KEY,
      ran_at INTEGER NOT NULL
    ) WITHOUT ROWID`,
  );
  const ran = new Set(
    sql
      .exec<{ name: string }>("SELECT name FROM steps")
      .toArray()
      .map((row) => row.name),
  );
  for (const owner of owners) {
    for (const [step, change] of Object.entries(owner.steps ?? {})) {
      const name = `${owner.name}/${step}`;
      if (ran.has(name)) continue;
      storage.transactionSync(() => {
        sql.exec(change);
        sql.exec(
          "INSERT INTO steps (name, ran_at) VALUES (?, ?)",
          name,
          Date.now(),
        );
      });
    }
  }
}
