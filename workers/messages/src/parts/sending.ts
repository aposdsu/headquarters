import {
  mayPost,
  whyNot,
  type MayChat,
  type MayPerson,
} from "../../../../lib/messages/may.ts";
import type {
  ChatState,
  CommandOf,
  MessagesEvent,
  MessageView,
} from "../../../../lib/messages/contract.ts";
import { messageFor } from "../changing.ts";
import { cardFor } from "../link-cards.ts";
import { mentionsToKeep } from "../mentions.ts";
import { nextNumber } from "../numbers.ts";
import { readOnce, Refused, type Chapter, type Part } from "../part.ts";
import { markRead } from "../read.ts";
import { mentionLater, pushLater } from "../pushes.ts";
import { showChat, unseenChat } from "../unseen.ts";
import {
  itemsFor,
  MESSAGE_COLUMNS,
  peopleIn,
  unreadIn,
  type KeptPoll,
  type MessageRow,
} from "../view.ts";
import type { Visible } from "../visible.ts";
import { putInMessage } from "./files.ts";

/** What `may` needs to know, from HQ's last states. */
export function asked(
  sql: SqlStorage,
  { memberId, chatId, seat }: Visible,
): { person: MayPerson; chat: MayChat } {
  const chat = sql
    .exec<{
      kind: string;
      size: number;
      read_only: string | null;
      takes_messages: number;
    }>(
      "SELECT kind, size, read_only, takes_messages FROM chats WHERE id = ?",
      chatId,
    )
    .one();
  const member = sql
    .exec<{ may_send: number }>(
      "SELECT may_send FROM members WHERE id = ?",
      memberId,
    )
    .one();
  return {
    person: { ...seat, maySend: member.may_send === 1 },
    chat: {
      kind: chat.kind as ChatState["kind"],
      size: chat.size,
      readOnly: chat.read_only === null ? null : JSON.parse(chat.read_only),
      takesMessages: chat.takes_messages === 1,
    },
  };
}

/**
 * Their message as it is now, if it isn't what the tab that sent it has: it was
 * changed since, or it asked for mentions or a card, which it may not have got.
 */
function changedSince(
  chapter: Chapter,
  place: Visible,
  { messageId, mentions, files, card }: CommandOf<"send">,
): MessageView | undefined {
  const [row] = chapter.sql.exec<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ? AND ${place.where}`,
    messageId,
    ...place.values(),
  );
  const [now] = row ? itemsFor(chapter, place, [row]) : [];
  if (now?.kind !== "message") return undefined;
  if (mentions?.length || files?.length || card) return now;
  const same =
    !now.gone &&
    now.editedAt === null &&
    !now.reactions.length &&
    !now.poll?.voters &&
    !now.poll?.endedAt;
  return same ? undefined : now;
}

function send(
  chapter: Chapter,
  {
    memberId,
    place,
    connection,
  }: {
    memberId: string;
    place: Visible;
    connection: WebSocket;
  },
  message: CommandOf<"send">,
): MessagesEvent {
  const { sql } = chapter;
  const { requestId, chatId, messageId, text } = message;
  const sent = (
    n: number,
    at: number,
    changed?: MessageView,
  ): MessagesEvent => ({
    type: "sent",
    requestId,
    chatId,
    messageId,
    n,
    at,
    ...(changed && { message: changed }),
  });

  // Sent again because its answer never arrived: the same answer, saved once.
  // The tab that sent it still has the first words, so it's given any newer ones.
  const [before] = sql.exec<{
    chat_id: string;
    sender_id: string | null;
    n: number;
    sent_at: number;
  }>(
    "SELECT chat_id, sender_id, n, sent_at FROM messages WHERE id = ?",
    messageId,
  );
  if (before) {
    if (before.chat_id !== chatId || before.sender_id !== memberId)
      throw new Refused("bad-request");
    return sent(
      before.n,
      before.sent_at,
      changedSince(chapter, place, message),
    );
  }

  const { person, chat } = asked(sql, place);
  if (!mayPost(person, chat, message))
    throw new Refused(whyNot(person, chat, "write") ?? "not-allowed");
  // Refused and not left out: whoever sent it would think it was all there.
  const files = message.files ?? [];
  const holds = putInMessage(chapter, place, messageId, files);
  // Only to one of this chat that they may read. One deleted while they wrote
  // is still answered, and the quote says it's gone.
  const replyTo = message.replyTo ?? null;
  if (replyTo !== null) messageFor(sql, place, replyTo);

  const mentions = mentionsToKeep(
    { kind: chat.kind, here: () => peopleIn(sql, chatId) },
    text,
    message.mentions,
  );

  const unseen = unseenChat(sql, chatId);
  const at = Date.now();
  const n = nextNumber(sql, chatId);
  const silent = message.silent ?? false;
  // Only which event it is: HQ says what each person may see of it, each time.
  const card = message.event
    ? JSON.stringify({
        kind: "event",
        eventId: message.event,
      } satisfies MessageView["card"])
    : message.card && !message.poll
      ? cardFor(chapter, place, messageId, text)
      : null;
  const poll = message.poll
    ? JSON.stringify({ ...message.poll, endedAt: null } satisfies KeptPoll)
    : null;
  sql.exec(
    `INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at, reply_to, mentions, card, poll, silent, holds)
     VALUES (?, ?, ?, 'message', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    chatId,
    n,
    messageId,
    memberId,
    text,
    at,
    replyTo,
    mentions,
    card,
    poll,
    silent ? 1 : 0,
    holds,
  );
  const row: MessageRow = {
    id: messageId,
    n,
    kind: "message",
    sender_id: memberId,
    text,
    sent_at: at,
    edited_at: null,
    deleted_at: null,
    removed_at: null,
    line: null,
    reply_to: replyTo,
    mentions,
    card,
    poll,
    silent: silent ? 1 : 0,
  };
  // The first message anyone has written there. Whoever didn't know of the chat
  // gets the whole of it first, on every tab, the one that wrote this included.
  if (unseen)
    showChat(
      chapter,
      chatId,
      ({ memberId: theirs, seat }) =>
        seat.inChat && theirs !== unseen.startedBy,
      { withPeople: false },
    );
  const once = readOnce();
  chapter.tellChat(
    chatId,
    { n, sentAt: at },
    (theirs) => ({
      type: "message",
      item: itemsFor(chapter, theirs, [row], once)[0],
    }),
    connection,
  );
  // Read is what was on screen, so not for a message sent from another chat, or
  // after waiting offline. Only when that clears something: it's one more row,
  // in place of the one this tab would write by saying it has read them.
  const onScreen = chapter.connections.attached(connection).chatId === chatId;
  if (
    onScreen &&
    (place.arranged.markedUnread || unreadIn(sql, place, 1).count > 0)
  )
    markRead(chapter, place, n);
  if (!silent) {
    pushLater(chapter, place, at);
    mentionLater(chapter, row);
  }
  // The tab that sent it draws it from this answer, with only the names that
  // count, where its files are and the card it got.
  const [saved] =
    message.mentions?.length || files.length > 0 || message.card
      ? itemsFor(chapter, place, [row], once)
      : [];
  return sent(n, at, saved?.kind === "message" ? saved : undefined);
}

/** Sending a message, and passing it on. */
export default {
  name: "sending",
  commands: { send },
  erased: {
    message: ({ sql }, chatId, messageId) => {
      sql.exec(
        "UPDATE messages SET card = NULL WHERE chat_id = ? AND id = ? AND card IS NOT NULL",
        chatId,
        messageId,
      );
    },
  },
} satisfies Part;
