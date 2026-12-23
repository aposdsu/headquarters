import {
  LIMITS,
  type CommandOf,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import {
  chatFor,
  itemsFor,
  MESSAGE_COLUMNS,
  peopleIn,
  unreadIn,
  type MessageRow,
} from "../view.ts";
import type { Visible } from "../visible.ts";

const PAGE = LIMITS.messagesAtATime;

/** The number of a message they may read, by its id. */
function numberOf(sql: SqlStorage, place: Visible, messageId: string): number {
  const [found] = sql.exec<{ n: number }>(
    `SELECT n FROM messages WHERE id = ? AND ${place.where}`,
    messageId,
    ...place.values,
  );
  if (!found) throw new Refused("gone");
  return found.n;
}

/** Up to `size` rows before or after a number, oldest first, and whether there are more. */
function rowsFrom(
  sql: SqlStorage,
  place: Visible,
  side: "before" | "after",
  n: number,
  size: number,
): { rows: MessageRow[]; more: boolean } {
  const [compare, order] = side === "before" ? ["<", "DESC"] : [">", "ASC"];
  const rows = sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages
       WHERE ${place.where} AND n ${compare} ? ORDER BY n ${order} LIMIT ?`,
      ...place.values,
      n,
      size + 1,
    )
    .toArray();
  const more = rows.length > size;
  if (more) rows.pop();
  return { rows: side === "before" ? rows.reverse() : rows, more };
}

const AFTER_ALL = Number.MAX_SAFE_INTEGER;

/** Whether someone wrote earlier than this, which they aren't shown. */
const hidesEarlier = (sql: SqlStorage, place: Visible, n: number) =>
  sql
    .exec(
      `SELECT 1 FROM messages WHERE chat_id = ? AND n < ?
         AND kind = 'message' AND NOT ${place.where} LIMIT 1`,
      place.chatId,
      n,
      ...place.values,
    )
    .toArray().length > 0;

function open(
  chapter: Chapter,
  { connection, place }: From<"open">,
  { requestId, chatId, around }: CommandOf<"open">,
): MessagesEvent {
  const { sql } = chapter;
  let rows: MessageRow[];
  let older: boolean;
  let newer = false;
  if (around) {
    const middle = numberOf(sql, place, around);
    const before = rowsFrom(sql, place, "before", middle, PAGE / 2);
    // From the number before it, so the message itself is among them.
    const after = rowsFrom(sql, place, "after", middle - 1, PAGE / 2 + 1);
    rows = [...before.rows, ...after.rows];
    older = before.more;
    newer = after.more;
  } else {
    ({ rows, more: older } = rowsFrom(sql, place, "before", AFTER_ALL, PAGE));
  }
  chapter.update(connection, { chatId });
  return {
    type: "chat",
    requestId,
    chat: chatFor(chapter, place),
    // Someone who's out of it isn't told who's in it now.
    people: place.seat.inChat ? peopleIn(sql, chatId) : [],
    items: itemsFor(chapter, place, rows),
    older,
    newer,
    hidden: !older && hidesEarlier(sql, place, rows[0]?.n ?? AFTER_ALL),
    firstUnread: unreadIn(sql, place).firstId,
  };
}

function older(
  chapter: Chapter,
  { place }: From<"older">,
  { requestId, chatId, before }: CommandOf<"older">,
): MessagesEvent {
  const { sql } = chapter;
  const from = numberOf(sql, place, before);
  const { rows, more } = rowsFrom(sql, place, "before", from, PAGE);
  return {
    type: "page",
    requestId,
    chatId,
    items: itemsFor(chapter, place, rows),
    more,
    hidden: !more && hidesEarlier(sql, place, rows[0]?.n ?? from),
  };
}

function newer(
  chapter: Chapter,
  { place }: From<"newer">,
  { requestId, chatId, after }: CommandOf<"newer">,
): MessagesEvent {
  const { sql } = chapter;
  const from = numberOf(sql, place, after);
  const { rows, more } = rowsFrom(sql, place, "after", from, PAGE);
  return {
    type: "page",
    requestId,
    chatId,
    items: itemsFor(chapter, place, rows),
    more,
    hidden: false,
  };
}

function read(
  chapter: Chapter,
  { memberId, place }: From<"read">,
  { chatId, upTo }: CommandOf<"read">,
): void {
  const { sql, tell } = chapter;
  const n = numberOf(sql, place, upTo);
  // Never back: another tab may have read further.
  if (n <= place.readTo) return;
  sql.exec(
    "UPDATE seats SET read_n = ? WHERE member_id = ? AND chat_id = ?",
    n,
    memberId,
    chatId,
  );
  tell(memberId, {
    type: "changed",
    chatId,
    messages: [],
    chat: chatFor(chapter, { ...place, readTo: n }),
    people: null,
  });
}

/** Opening a chat, going through its messages, and keeping how far each person has read. */
export default {
  name: "reading",
  commands: {
    open,
    older,
    newer,
    read,
    leave: ({ update }, { connection }) => update(connection, { chatId: null }),
  },
} satisfies Part;
