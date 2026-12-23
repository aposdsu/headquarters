import type {
  MessagesEvent,
  MessageView,
} from "../../../lib/messages/contract.ts";
import { Refused, type Chapter } from "./part.ts";
import { chatFor, itemsFor, MESSAGE_COLUMNS, type MessageRow } from "./view.ts";
import { visible, type Visible } from "./visible.ts";

// What every feature that changes a message needs: finding it, and telling
// whoever is looking.

export const isGone = (row: MessageRow) =>
  row.deleted_at !== null || row.removed_at !== null;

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

/** A message and, when something about the chat changed with it, the chat. */
function changedFor(
  chapter: Chapter,
  place: Visible,
  row: MessageRow,
  withChat: boolean,
): MessagesEvent {
  return {
    type: "changed",
    chatId: place.chatId,
    messages: itemsFor(chapter, place, [row]) as MessageView[],
    chat: withChat ? chatFor(chapter, place) : null,
    people: null,
  };
}

/**
 * Tells everyone in the chat who may read a message how it is now. It goes with
 * the chat only when it's the latest one, which the list shows.
 */
export function tellChanged(
  chapter: Chapter,
  chatId: string,
  row: MessageRow,
): void {
  const later = chapter.sql
    .exec(
      "SELECT 1 FROM messages WHERE chat_id = ? AND n > ? AND kind = 'message' LIMIT 1",
      chatId,
      row.n,
    )
    .toArray();
  chapter.tellChat(chatId, row.sent_at, (place) =>
    changedFor(chapter, place, row, later.length === 0),
  );
}

/**
 * Tells everyone with a tab open who could read a message that it's gone,
 * people who are out of the chat too: its words have to leave every screen. The
 * chat goes with it, because it may have been unread.
 */
export function tellGone(
  chapter: Chapter,
  chatId: string,
  row: MessageRow,
): void {
  const { sql, connections, tell } = chapter;
  const online = new Set(
    connections.all().map((one) => connections.attached(one).memberId),
  );
  for (const memberId of online) {
    const place = visible(sql, memberId, chatId);
    if (!place) continue;
    const could = sql
      .exec(
        `SELECT 1 FROM messages WHERE id = ? AND ${place.where}`,
        row.id,
        ...place.values(),
      )
      .toArray();
    if (could.length > 0) tell(memberId, changedFor(chapter, place, row, true));
  }
}
