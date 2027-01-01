import type {
  ChatItem,
  ChatState,
  ChatView,
  EventOf,
  MessageView,
  PersonView,
  Quote,
} from "../../../lib/messages/contract.ts";
import { quoteOf } from "../../../lib/messages/quote.ts";
import { cardView } from "./link-cards.ts";
import { mentionedIn, mentionsOf } from "./mentions.ts";
import type { Chapter, Once } from "./part.ts";
import { isClosed } from "./restoring.ts";
import { chatPhotoFor, filesOf, viewOf } from "./storage.ts";
import {
  FOR_GOOD,
  isMuted,
  type Kept,
  type Look,
  type Visible,
} from "./visible.ts";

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
  reply_to: string | null;
  mentions: string | null;
  card: string | null;
  poll: string | null;
  silent: number;
};
export const MESSAGE_COLUMNS =
  "id, n, kind, sender_id, text, sent_at, edited_at, deleted_at, removed_at, line, reply_to, mentions, card, poll, silent";

const parsed = <T>(value: string | null): T | null =>
  value === null ? null : (JSON.parse(value) as T);

export const goneOf = (
  row: Pick<MessageRow, "deleted_at" | "removed_at">,
): MessageView["gone"] =>
  row.removed_at !== null
    ? "removed"
    : row.deleted_at !== null
      ? "deleted"
      : null;

export const cardOf = (row: MessageRow) => cardView(row.card);

/** A poll as it's kept with its message. */
export type KeptPoll = {
  options: string[];
  many: boolean;
  endedAt: number | null;
};
export const pollOf = (row: Pick<MessageRow, "poll">) =>
  parsed<KeptPoll>(row.poll);

/** The same as this person sees it, before anyone's votes are counted. */
function pollView(row: MessageRow, { outSince }: Visible): MessageView["poll"] {
  const poll = pollOf(row);
  if (!poll) return null;
  const { options, many, endedAt } = poll;
  return {
    options: options.map((text) => ({ text, votes: 0 })),
    many,
    voters: 0,
    yours: [],
    // Someone who went before it ended isn't told that it did.
    endedAt:
      endedAt !== null && endedAt < (outSince ?? Infinity) ? endedAt : null,
  };
}

/**
 * These messages with the words this person may read: for someone who's out of
 * the chat, what each said when they went, whatever it was edited to since.
 */
export function asWordedFor<Row extends MessageRow>(
  sql: SqlStorage,
  { chatId, outSince }: Visible,
  rows: readonly Row[],
): Row[] {
  const isLater = (row: MessageRow) =>
    outSince !== null && row.edited_at !== null && row.edited_at >= outSince;
  const later = rows.filter(isLater).map((row) => row.id);
  if (later.length === 0) return [...rows];
  // Each row is what a message said until then, so the first one to end after
  // they went is what they last saw.
  const wordings = sql
    .exec<{
      message_id: string;
      at: number;
      text: string | null;
      mentions: string | null;
    }>(
      `SELECT message_id, at, text, mentions FROM earlier_wording
       WHERE chat_id = ? AND message_id IN (SELECT value FROM json_each(?))
       ORDER BY at`,
      chatId,
      JSON.stringify(later),
    )
    .toArray();
  return rows.map((row) => {
    if (!isLater(row)) return row;
    const theirs = wordings.filter((one) => one.message_id === row.id);
    const seen = theirs.filter((one) => one.at < outSince!);
    return {
      ...row,
      // Without its old words, none are better than ones they may not read.
      text: theirs[seen.length]?.text ?? null,
      mentions: theirs[seen.length]?.mentions ?? null,
      edited_at: seen.at(-1)?.at ?? null,
    };
  });
}

/** What was said and what happened, as this person sees it. */
export function itemsFor(
  { sql, fill }: Chapter,
  place: Visible,
  rows: readonly MessageRow[],
  once?: Once,
): ChatItem[] {
  const items = unfilled(sql, place, rows);
  const messages = items.filter(
    (item): item is MessageView => item.kind === "message",
  );
  if (messages.length > 0) fill(place, messages, once);
  return items;
}

/** The same with only what's in the rows, without what the parts add to them. */
function unfilled(
  sql: SqlStorage,
  place: Visible,
  rows: readonly MessageRow[],
): ChatItem[] {
  const { chatId } = place;
  return asWordedFor(sql, place, rows).map((row): ChatItem => {
    const { id, n, sent_at: at } = row;
    if (row.kind === "line")
      return { kind: "line", id, chatId, n, at, line: JSON.parse(row.line!) };
    const from = row.sender_id!;
    const gone = goneOf(row);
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
      // With none of its words: the replies part adds those this person may read.
      replyTo:
        gone || row.reply_to === null
          ? null
          : { state: "earlier", messageId: row.reply_to },
      mentions: gone ? [] : mentionsOf(row.mentions),
      files: [],
      card: gone ? null : cardOf(row),
      poll: gone ? null : pollView(row, place),
      reactions: [],
    };
  });
}

/**
 * What this person may be shown of each of these messages of the chat, worked
 * out each time and never kept: its words only when they may read it now.
 */
export function quotesFor(
  chapter: Chapter,
  place: Visible,
  messageIds: readonly string[],
): Map<string, Quote> {
  const { sql } = chapter;
  const ids = [...new Set(messageIds)];
  const quotes = new Map<string, Quote>();
  if (ids.length === 0) return quotes;
  const some = ids.map(() => "?").join();
  // By their ids, or SQLite could go through all of the chat for them.
  const rows = sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages INDEXED BY messages_by_id
       WHERE id IN (${some}) AND kind = 'message' AND ${place.where}`,
      ...ids,
      ...place.values(),
    )
    .toArray();
  // A one-to-one shows what was said before a block, so its quotes do too.
  const direct =
    sql
      .exec(
        "SELECT 1 FROM chats WHERE id = ? AND kind = 'direct'",
        place.chatId,
      )
      .toArray().length > 0;
  const held = filesOf(sql, place.chatId, ids);
  // A quote says what files a message holds. Nothing else that a part adds is
  // in it: no reactions, no quote of its own.
  for (const item of unfilled(sql, place, rows))
    if (item.kind === "message")
      quotes.set(
        item.id,
        quoteOf({
          ...item,
          ...(direct && { hidden: false }),
          files: held
            .filter((file) => file.message_id === item.id)
            .map((file) => viewOf(chapter, place.chatId, file)),
        }),
      );
  if (quotes.size === ids.length) return quotes;
  const there = new Set(
    sql
      .exec<{ id: string }>(
        `SELECT id FROM messages INDEXED BY messages_by_id
         WHERE id IN (${some}) AND chat_id = ?`,
        ...ids,
        place.chatId,
      )
      .toArray()
      .map(({ id }) => id),
  );
  for (const messageId of ids)
    if (!quotes.has(messageId))
      quotes.set(messageId, {
        // One that isn't there any more was erased.
        state: there.has(messageId) ? "earlier" : "deleted",
        messageId,
      });
  return quotes;
}

/** The pinned message, only for someone in the chat who may read it. */
function pinnedFor(
  chapter: Chapter,
  place: Visible,
  messageId: string | null,
): Quote | null {
  if (messageId === null || !place.seat.inChat) return null;
  const quote = quotesFor(chapter, place, [messageId]).get(messageId);
  return quote?.state === "shown" || quote?.state === "blocked" ? quote : null;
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

/**
 * The people in a chat now, from the list saved with it, which any change to
 * one of them clears. Without it, this reads two rows for each person.
 */
export function peopleIn(sql: SqlStorage, chatId: string): PersonView[] {
  const [chat] = sql.exec<{ people: string | null }>(
    "SELECT people FROM chats WHERE id = ?",
    chatId,
  );
  if (chat?.people) return JSON.parse(chat.people) as PersonView[];
  const people = sql
    .exec<PersonRow>(
      `SELECT member_id, name, admin, gone FROM seats
       JOIN members ON members.id = member_id
       WHERE chat_id = ? AND here = 1 ORDER BY member_id`,
      chatId,
    )
    .toArray()
    .map(personFrom);
  sql.exec(
    "UPDATE chats SET people = ? WHERE id = ?",
    JSON.stringify(people),
    chatId,
  );
  return people;
}

/**
 * The first few people besides this one. Both of a one-to-one always count,
 * and a chat with only yourself in it lists you.
 */
const firstPeople = (
  sql: SqlStorage,
  place: Visible,
  kind: string,
  saved: string | null,
): PersonView[] => {
  const others = othersOf(sql, place, kind, saved);
  if (others.length > 0 || kind !== "direct") return others;
  return sql
    .exec<PersonRow>(
      `SELECT member_id, name, admin, gone FROM seats
       JOIN members ON members.id = member_id
       WHERE chat_id = ? AND member_id = ?`,
      place.chatId,
      place.memberId,
    )
    .toArray()
    .map(personFrom);
};

const othersOf = (
  sql: SqlStorage,
  { chatId, memberId }: Visible,
  kind: string,
  /** The people saved with the chat, when it has them. */
  saved: string | null,
): PersonView[] =>
  // From the saved list, which is in the same order, when there is one. A
  // one-to-one also counts someone who left, which the list leaves out.
  saved !== null && kind !== "direct"
    ? (JSON.parse(saved) as PersonView[])
        .filter((one) => one.memberId !== memberId)
        .slice(0, 4)
    : sql
        .exec<PersonRow>(
          `SELECT member_id, name, admin, gone FROM seats
       JOIN members ON members.id = member_id
       WHERE chat_id = ? AND member_id <> ? ${kind === "direct" ? "" : "AND here = 1"}
       ORDER BY member_id LIMIT 4`,
          chatId,
          memberId,
        )
        .toArray()
        .map(personFrom);

/** Screens say "99+" from here, so nothing is counted past it. */
const MANY_UNREAD = 100;

/** What's new to someone in a chat: what others wrote after what they read. */
export function unreadIn(
  sql: SqlStorage,
  place: Visible,
  /** Stops counting here. */
  most = MANY_UNREAD,
): { count: number; firstId: string | null } {
  const { memberId, readTo, blocked, where, values } = place;
  // As one value, because a query takes 100 at most.
  const notBlocked =
    blocked.size > 0
      ? "AND sender_id NOT IN (SELECT value FROM json_each(?))"
      : "";
  // SQLite gives `id` from the row MIN chose.
  const { count, id } = sql
    .exec<{ count: number; first: number | null; id: string | null }>(
      `SELECT COUNT(*) AS count, MIN(n) AS first, id FROM (
         SELECT n, id FROM messages
         WHERE ${where} AND kind = 'message' AND sender_id <> ?
           AND deleted_at IS NULL AND removed_at IS NULL ${notBlocked}
         ORDER BY n LIMIT ?)`,
      ...values({ after: readTo }),
      memberId,
      ...(blocked.size > 0 ? [JSON.stringify([...blocked])] : []),
      most,
    )
    .one();
  return { count, firstId: id };
}

/**
 * Whether a chat is in someone's Archived: until someone they haven't blocked
 * writes there, and for as long as it's muted.
 */
export function isArchived(sql: SqlStorage, place: Visible): boolean {
  const { arranged, blocked, where, values } = place;
  if (arranged.archivedN === null) return false;
  if (isMuted(arranged)) return true;
  return (
    sql
      .exec(
        `SELECT 1 FROM messages WHERE ${where} AND kind = 'message'
           AND sender_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
        ...values({ after: arranged.archivedN }),
        JSON.stringify([...blocked]),
      )
      .toArray().length === 0
  );
}

export type ChatRow = {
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

/** How a chat looks, from its row here or in a copy. */
export const lookFrom = (chat: ChatRow): Look => ({
  name: chat.name,
  description: chat.description,
  size: chat.size,
  everyone: chat.everyone === 1,
  event: parsed(chat.event),
  settings: parsed(chat.settings),
  readOnly: parsed(chat.read_only),
  takesMessages: chat.takes_messages === 1,
});

/** What kind of chat it is and how it looks now, or null before HQ has sent it. */
export function lookOf(
  sql: SqlStorage,
  chatId: string,
): {
  kind: ChatState["kind"];
  look: Look;
  pinnedId: string | null;
  photoId: string | null;
  people: string | null;
} | null {
  const [chat] = sql.exec<
    ChatRow & {
      pinned_message: string | null;
      photo: string | null;
      people: string | null;
    }
  >(
    `SELECT kind, name, description, takes_messages, everyone, event,
       settings, read_only, size, pinned_message, photo, people
     FROM chats WHERE id = ?`,
    chatId,
  );
  return chat
    ? {
        kind: chat.kind as ChatState["kind"],
        look: lookFrom(chat),
        pinnedId: chat.pinned_message,
        photoId: chat.photo,
        people: chat.people,
      }
    : null;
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
export function chatFor(
  chapter: Chapter,
  place: Visible,
  /** What's new to them there, for a caller that has counted it. */
  unread = unreadIn(chapter.sql, place),
): ChatView {
  const { sql } = chapter;
  const { chatId, memberId, seat, arranged, where, values } = place;
  // While it's being restored, it's on the list with nothing of what was said.
  const closed = isClosed(sql, chatId);
  const { kind, look, pinnedId, photoId, people } = lookOf(sql, chatId)!;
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
  // Only a chat with something unread can have a mention that is.
  const mention = closed || unread.count === 0 ? null : mentionedIn(sql, place);
  const shown = seat.inChat
    ? { ...look, first: firstPeople(sql, place, kind, people) }
    : (place.kept ?? UNKNOWN);
  return {
    chatId,
    kind,
    ...shown,
    // Whoever went isn't shown one that was set since.
    photo: seat.inChat ? chatPhotoFor(chapter, chatId, photoId) : null,
    you: {
      ...seat,
      lets: [...seat.lets],
      leftHow: place.leftHow,
      maySend: may_send === 1,
      unread: closed ? 0 : unread.count,
      markedUnread: arranged.markedUnread,
      mentionedBy: mention?.by ?? null,
      mentionedIn: mention?.messageId ?? null,
      mutedUntil: !isMuted(arranged)
        ? null
        : arranged.mutedUntil === FOR_GOOD
          ? "for-good"
          : arranged.mutedUntil,
      mentionsThrough: arranged.mentionsThrough,
      pinnedAt: arranged.pinnedAt,
      archived: isArchived(sql, place),
      ...(arranged.clearedN !== null &&
        last[0]?.kind !== "message" && { deleted: true }),
    },
    last: closed ? null : (itemsFor(chapter, place, last)[0] ?? null),
    movedAt: last[0]?.sent_at ?? place.since,
    pinned: closed ? null : pinnedFor(chapter, place, pinnedId),
  };
}
