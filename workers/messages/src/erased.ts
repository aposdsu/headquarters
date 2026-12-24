/**
 * Whether a member's account was erased. A state that was on its way when it
 * was, or a copy that's restored, mustn't bring anything of theirs back.
 */
export const isErased = (sql: SqlStorage, memberId: string): boolean =>
  sql
    .exec("SELECT 1 FROM erased_members WHERE member_id = ?", memberId)
    .toArray().length > 0;

/** The same for a chat that HQ deleted: a copy mustn't bring it back. */
export const isChatErased = (sql: SqlStorage, chatId: string): boolean =>
  sql.exec("SELECT 1 FROM erased_chats WHERE chat_id = ?", chatId).toArray()
    .length > 0;
