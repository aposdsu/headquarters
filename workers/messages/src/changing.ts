import type {
  ChatView,
  MessagesEvent,
  MessageView,
} from "../../../lib/messages/contract.ts";
import { readOnce, Refused, type Chapter, type Once } from "./part.ts";
import { filesLeave } from "./storage.ts";
import {
  chatFor,
  goneOf,
  itemsFor,
  MESSAGE_COLUMNS,
  unreadIn,
  type MessageRow,
} from "./view.ts";
import { visible, type Visible } from "./visible.ts";

// What every feature that changes a message needs: finding it, and telling
// whoever is looking.

export const isGone = (row: MessageRow) => goneOf(row) !== null;

/** A deleted or removed message is kept out of sight this long, in case someone reports it. */
export const KEPT_MS = 14 * 24 * 60 * 60_000;

/** Whether its words are past keeping, even if nothing has erased them yet. */
export function wordsErased(row: MessageRow, now: number): boolean {
  const goneAt = row.removed_at ?? row.deleted_at;
  return goneAt !== null && now >= goneAt + KEPT_MS;
}

/** Has the words of a message that went at this time erased when that's over. */
export const eraseWordsLater = (
  { later }: Chapter,
  messageId: string,
  goneAt: number,
) => later(goneAt + KEPT_MS, "erase-words", messageId);

/**
 * When each message of a chat was deleted or removed, for the last 60 days.
 * It's known here even when the message itself was lost.
 */
export const goneMarks = (
  sql: SqlStorage,
  chatId: string,
): ReadonlyMap<string, { at: number; how: "deleted_at" | "removed_at" }> =>
  new Map(
    sql
      .exec<{ message_id: string; at: number; removed: number }>(
        "SELECT message_id, at, removed FROM gone_messages WHERE chat_id = ?",
        chatId,
      )
      .toArray()
      .map(({ message_id, at, removed }) => [
        message_id,
        { at, how: removed === 1 ? "removed_at" : "deleted_at" },
      ]),
  );

/** Unpins a message that's going, or keeps an undo from pinning it again. */
export const unpin = (
  sql: SqlStorage,
  chatId: string,
  messageId: string,
): void =>
  void sql.exec(
    `UPDATE chats SET pinned_message = NULLIF(pinned_message, ?2),
       replaced_pin = NULLIF(replaced_pin, ?2)
     WHERE id = ?1 AND ?2 IN (pinned_message, replaced_pin)`,
    chatId,
    messageId,
  );

/**
 * Takes a message from every screen: deleted by whoever sent it, or removed by
 * someone else. Its words are erased once nobody can report it any more.
 */
export function hideMessage(
  chapter: Chapter,
  chatId: string,
  row: MessageRow,
  how: "deleted_at" | "removed_at",
): void {
  const now = Date.now();
  chapter.sql.exec(
    `UPDATE messages SET ${how} = ? WHERE chat_id = ? AND n = ?`,
    now,
    chatId,
    row.n,
  );
  unpin(chapter.sql, chatId, row.id);
  filesLeave(chapter, chatId, row.id);
  chapter.sql.exec(
    `INSERT INTO gone_messages (chat_id, message_id, at, removed)
     VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    chatId,
    row.id,
    now,
    how === "removed_at" ? 1 : 0,
  );
  eraseWordsLater(chapter, row.id, now);
  tellGone(chapter, chatId, { ...row, [how]: now });
}

/**
 * The message with this id, deleted ones included. Refused as "gone" when
 * they can't read it, which looks the same as one that was never there.
 */
export function messageFor(
  sql: SqlStorage,
  place: Visible,
  messageId: string,
): MessageRow {
  const [row] = sql.exec<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM messages
     WHERE id = ? AND kind = 'message' AND ${place.where}`,
    messageId,
    ...place.values(),
  );
  if (!row) throw new Refused("gone");
  return row;
}

const changedFor = (
  chapter: Chapter,
  place: Visible,
  row: MessageRow,
  chat: ChatView | null,
  once?: Once,
): MessagesEvent => ({
  type: "changed",
  chatId: place.chatId,
  messages: itemsFor(chapter, place, [row], once) as MessageView[],
  chat,
  people: null,
});

/**
 * Tells everyone in the chat who may read a message how it is now. It goes
 * without the chat, which would be made again for each of them.
 */
export function tellChanged(
  chapter: Chapter,
  chatId: string,
  row: MessageRow,
): void {
  const once = readOnce();
  chapter.tellChat(chatId, { n: row.n, sentAt: row.sent_at }, (place) =>
    changedFor(chapter, place, row, null, once),
  );
}

/**
 * Tells everyone with a tab open who could read a message that it's gone,
 * people who are out of the chat too: its words have to leave every screen. The
 * chat goes with it, because it may have been unread.
 */
function tellGone(chapter: Chapter, chatId: string, row: MessageRow): void {
  const { sql, connections, tell } = chapter;
  const online = new Set(
    connections.all().map((one) => connections.attached(one).memberId),
  );
  for (const memberId of online) {
    const place = visible(sql, memberId, chatId);
    if (!place) continue;
    if (!place.mayRead(row.n, row.sent_at)) continue;
    const unread = unreadIn(sql, place);
    const chat = chatFor(chapter, place, unread);
    tell(memberId, changedFor(chapter, place, row, chat));
  }
}
