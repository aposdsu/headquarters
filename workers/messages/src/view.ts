import type {
  ChatItem,
  ChatState,
  ChatView,
  EventOf,
  MessageView,
  PersonView,
} from "../../../lib/messages/contract.ts";
import type { Chapter } from "./part.ts";
import type { Kept, Look, Visible } from "./visible.ts";

/** A row of `messages`: a message, or a gray line. */
export type MessageRow = {
  id: string;
  n: number;
  kind: string;
  sender_id: string | null;
  text: string | null;
  sent_at: number;
  edited_at: number | null;
  deleted_at: number | null;
  removed_at: number | null;
  line: string | null;
  silent: number;
};
export const MESSAGE_COLUMNS =
  "id, n, kind, sender_id, text, sent_at, edited_at, deleted_at, removed_at, line, silent";

/** What was said and what happened, as this person sees it. */
export function itemsFor(
  { fill }: Chapter,
  place: Visible,
  rows: readonly MessageRow[],
): ChatItem[] {
  const { chatId } = place;
  const items = rows.map((row): ChatItem => {
    const { id, n, sent_at: at } = row;
    if (row.kind === "line")
      return { kind: "line", id, chatId, n, at, line: JSON.parse(row.line!) };
    const from = row.sender_id!;
    const gone =
      row.removed_at !== null
        ? "removed"
        : row.deleted_at !== null
          ? "deleted"
          : null;
    return {
      kind: "message",
      id,
      chatId,
      n,
      at,
      from,
      text: gone ? "" : (row.text ?? ""),
      gone,
      editedAt: row.edited_at,
      hidden: place.blocked.has(from),
      silent: row.silent === 1,
      replyTo: null,
      mentions: [],
      files: [],
      card: null,
      poll: null,
      reactions: [],
    };
  });
  const messages = items.filter(
    (item): item is MessageView => item.kind === "message",
  );
  if (messages.length > 0) fill(place, messages);
  return items;
}

type PersonRow = {
  member_id: string;
  name: string;
  admin: number;
  gone: string | null;
};
const personFrom = (row: PersonRow): PersonView => ({
  memberId: row.member_id,
  name: row.name,
  isAdmin: row.admin === 1,
  gone: row.gone as PersonView["gone"],
});

/** What's true of someone in every chat. */
export function youOf(
  sql: SqlStorage,
  memberId: string,
): EventOf<"you">["you"] {
  const member = sql
    .exec<{
      may_send: number;
      show_seen: number;
      show_online: number;
      blocked: string;
    }>(
      "SELECT may_send, show_seen, show_online, blocked FROM members WHERE id = ?",
      memberId,
    )
    .one();
  return {
    memberId,
    maySend: member.may_send === 1,
    showSeen: member.show_seen === 1,
    showOnline: member.show_online === 1,
    blocked: JSON.parse(member.blocked) as string[],
  };
}

/** The people in a chat now. */
export const peopleIn = (sql: SqlStorage, chatId: string): PersonView[] =>
  sql
    .exec<PersonRow>(
      `SELECT member_id, name, admin, gone FROM seats
       JOIN members ON members.id = member_id
       WHERE chat_id = ? AND here = 1`,
      chatId,
    )
    .toArray()
    .map(personFrom);

/** The first few people besides this one. Both of a one-to-one always count. */
const firstPeople = (
  sql: SqlStorage,
  { chatId, memberId }: Visible,
  kind: string,
): PersonView[] =>
  sql
    .exec<PersonRow>(
      `SELECT member_id, name, admin, gone FROM seats
       JOIN members ON members.id = member_id
       WHERE chat_id = ? AND member_id <> ? ${kind === "direct" ? "" : "AND here = 1"}
       LIMIT 4`,
      chatId,
      memberId,
    )
    .toArray()
    .map(personFrom);

/**
 * How far someone has read: what they said they had, or their own latest message
 * when that's later, since they had the chat open to write it. Worked out here
 * because keeping it would write a third row for every message.
 */
export function readUpTo(sql: SqlStorage, place: Visible): number {
  const { memberId, readTo, where, values } = place;
  const [own] = sql.exec<{ n: number }>(
    `SELECT n FROM messages WHERE ${where} AND sender_id = ?
     ORDER BY n DESC LIMIT 1`,
    ...values({ after: readTo }),
    memberId,
  );
  return own?.n ?? readTo;
}

/** What's new to someone in a chat: what others wrote after what they read. */
export function unreadIn(
  sql: SqlStorage,
  place: Visible,
): { count: number; firstId: string | null } {
  const { memberId, blocked, where, values } = place;
  // As one value, because a query takes 100 at most.
  const notBlocked =
    blocked.size > 0
      ? "AND sender_id NOT IN (SELECT value FROM json_each(?))"
      : "";
  // SQLite gives `id` from the row MIN chose.
  const { count, id } = sql
    .exec<{ count: number; first: number | null; id: string | null }>(
      `SELECT COUNT(*) AS count, MIN(n) AS first, id FROM messages
       WHERE ${where} AND kind = 'message' AND sender_id <> ?
         AND deleted_at IS NULL AND removed_at IS NULL ${notBlocked}`,
      ...values({ after: readUpTo(sql, place) }),
      memberId,
      ...(blocked.size > 0 ? [JSON.stringify([...blocked])] : []),
    )
    .one();
  return { count, firstId: id };
}

type ChatRow = {
  kind: string;
  name: string | null;
  description: string | null;
  takes_messages: number;
  everyone: number;
  event: string | null;
  settings: string | null;
  read_only: string | null;
  size: number;
};

const parsed = <T>(value: string | null): T | null =>
  value === null ? null : (JSON.parse(value) as T);

/** What kind of chat it is and how it looks now, or null before HQ has sent it. */
export function lookOf(
  sql: SqlStorage,
  chatId: string,
): { kind: ChatState["kind"]; look: Look } | null {
  const [chat] = sql.exec<ChatRow>(
    `SELECT kind, name, description, takes_messages, everyone, event,
       settings, read_only, size FROM chats WHERE id = ?`,
    chatId,
  );
  if (!chat) return null;
  return {
    kind: chat.kind as ChatState["kind"],
    look: {
      name: chat.name,
      description: chat.description,
      size: chat.size,
      everyone: chat.everyone === 1,
      event: parsed(chat.event),
      settings: parsed(chat.settings),
      readOnly: parsed(chat.read_only),
      takesMessages: chat.takes_messages === 1,
    },
  };
}

/** All that can be said of a chat someone was only ever known to be out of. */
const UNKNOWN: Kept = {
  name: null,
  description: null,
  size: 0,
  first: [],
  everyone: false,
  event: null,
  settings: null,
  readOnly: null,
  takesMessages: true,
};

/** One chat as this person sees it on their list and at its top. */
export function chatFor(chapter: Chapter, place: Visible): ChatView {
  const { sql } = chapter;
  const { chatId, memberId, seat, where, values } = place;
  const { kind, look } = lookOf(sql, chatId)!;
  const { may_send } = sql
    .exec<{ may_send: number }>(
      "SELECT may_send FROM members WHERE id = ?",
      memberId,
    )
    .one();
  const newest = (only: string) =>
    sql
      .exec<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages
         WHERE ${where} ${only} ORDER BY n DESC LIMIT 1`,
        ...values(),
      )
      .toArray();
  // The latest message, or a line when nobody has written.
  let last = newest("");
  if (last[0]?.kind === "line") {
    const message = newest("AND kind = 'message'");
    if (message.length > 0) last = message;
  }
  const shown = seat.inChat
    ? { ...look, first: firstPeople(sql, place, kind) }
    : (place.kept ?? UNKNOWN);
  return {
    chatId,
    kind,
    ...shown,
    photo: null,
    you: {
      ...seat,
      lets: [...seat.lets],
      leftHow: place.leftHow,
      maySend: may_send === 1,
      unread: unreadIn(sql, place).count,
      markedUnread: false,
      mentionedBy: null,
      mutedUntil: null,
      mentionsThrough: true,
      pinnedAt: null,
      archived: false,
    },
    last: itemsFor(chapter, place, last)[0] ?? null,
    movedAt: last[0]?.sent_at ?? place.since,
    pinned: null,
  };
}
