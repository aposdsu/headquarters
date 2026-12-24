/**
 * The next message's number in a chat. One is never used twice, not even the
 * newest one's after it's erased: how far someone has read is a number.
 */
export const nextNumber = (sql: SqlStorage, chatId: string): number =>
  sql
    .exec<{ n: number }>(
      `SELECT MAX(
         COALESCE((SELECT MAX(n) FROM messages WHERE chat_id = ?1), 0),
         COALESCE((SELECT erased_n FROM chats WHERE id = ?1), 0)
       ) + 1 AS n`,
      chatId,
    )
    .one().n;

/** The newest message's or line's number, or 0. */
export const newestNumber = (sql: SqlStorage, chatId: string): number =>
  sql
    .exec<{ n: number | null }>(
      "SELECT MAX(n) AS n FROM messages WHERE chat_id = ?",
      chatId,
    )
    .one().n ?? 0;

/** Room for the service's clock having once been behind. */
export const MARGIN = 60_000;

/**
 * A number everything from this time on comes after. Found by halving, so it
 * reads a few rows however long the chat is, where looking through it for the
 * exact one could read them all. It can be a little low, never too high.
 */
export function numberBefore(
  sql: SqlStorage,
  chatId: string,
  time: number,
): number {
  let before = 0;
  let from = newestNumber(sql, chatId) + 1;
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2);
    // Only messages: a line can come late, with a time from before the rest.
    const [next] = sql.exec<{ sent_at: number }>(
      `SELECT sent_at FROM messages
       WHERE chat_id = ? AND n >= ? AND kind = 'message' ORDER BY n LIMIT 1`,
      chatId,
      middle,
    );
    if (next && next.sent_at < time - MARGIN) before = middle;
    else from = middle;
  }
  return before;
}
