type Row = { memberId: string };

/**
 * What the server last confirmed for each person in a list whose changes show
 * before they're saved. Saves can overlap, so each one settles only the rows
 * still as it sent them: a newer change to the same person has its own save.
 */
export class SavedRows<T extends Row> {
  private saved: Map<string, T>;

  constructor(rows: T[]) {
    this.saved = byMember(rows);
  }

  /** The list with these changes in it, as they're sent. */
  show(rows: T[], sent: T[]): T[] {
    const changed = byMember(sent);
    return rows.map((r) => changed.get(r.memberId) ?? r);
  }

  /**
   * The list once a save has finished: `confirmed` is what the server now has
   * for the rows sent, left out when the save failed.
   */
  settle(sent: T[], confirmed: T[] = []): (rows: T[]) => T[] {
    for (const row of confirmed) this.saved.set(row.memberId, row);
    // Read now, not when the list is next drawn.
    const settled = new Map(sent.map((r) => [r, this.saved.get(r.memberId)]));
    return (rows) => rows.map((r) => settled.get(r) ?? r);
  }
}

const byMember = <T extends Row>(rows: T[]) =>
  new Map(rows.map((r) => [r.memberId, r]));
