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
