/** A chat that's closed while it's put back as it was. */
export type Restore = {
  run: string;
  /** The highest number of a message in the copy it comes from. */
  newest: number;
  /**
   * Which state from HQ opens the chat: the one sent for this run, or the next
   * newer one. Null until everything is back, and nothing opens it before.
   */
  opens_with: "asked" | "newer" | null;
};

export const restoreOf = (sql: SqlStorage, chatId: string): Restore | null =>
  sql
    .exec<Restore>(
      "SELECT run, newest, opens_with FROM restores WHERE chat_id = ?",
      chatId,
    )
    .toArray()
    .at(0) ?? null;

/** Whether nobody may read or write there for now. */
export const isClosed = (sql: SqlStorage, chatId: string): boolean =>
  restoreOf(sql, chatId) !== null;
