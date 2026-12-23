import {
  may,
  mayPost,
  type MayChat,
  type MayPerson,
} from "../../../../lib/messages/may.ts";
import type {
  ChatState,
  CommandOf,
  MessagesEvent,
  MessageView,
  Refusal,
} from "../../../../lib/messages/contract.ts";
import { Refused, type Chapter, type Part } from "../part.ts";
import type { Visible } from "../visible.ts";

/** What `may` needs to know, from HQ's last states. */
function asked(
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

/** Why someone can't write, for the words the screen shows. */
function whyNot(person: MayPerson, chat: MayChat): Refusal {
  if (!person.inChat) return "not-allowed";
  if (chat.readOnly !== null) return "read-only";
  if (!chat.takesMessages) return "cant-get-messages";
  if (!person.maySend) return "sending-off";
  return "not-allowed";
}

function send(
  { sql, tellChat }: Chapter,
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
  const { requestId, chatId, messageId, text } = message;
  const sent = (n: number, at: number): MessagesEvent => ({
    type: "sent",
    requestId,
    chatId,
    messageId,
    n,
    at,
  });

  // Sent again because its answer never arrived: the same answer, saved once.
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
    return sent(before.n, before.sent_at);
  }

  const { person, chat } = asked(sql, place);
  if (!mayPost(person, chat, message))
    throw new Refused(
      may(person, chat, "write") ? "not-allowed" : whyNot(person, chat),
    );
  // Refused and not left out: whoever sent it would think it was all there.
  if (
    message.files?.length ||
    message.event ||
    message.poll ||
    message.replyTo ||
    message.mentions?.length
  )
    throw new Refused("bad-request");

  const at = Date.now();
  const { n } = sql
    .exec<{ n: number }>(
      "SELECT COALESCE(MAX(n), 0) + 1 AS n FROM messages WHERE chat_id = ?",
      chatId,
    )
    .one();
  const silent = message.silent ?? false;
  sql.exec(
    `INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at, silent)
     VALUES (?, ?, ?, 'message', ?, ?, ?, ?)`,
    chatId,
    n,
    messageId,
    memberId,
    text,
    at,
    silent ? 1 : 0,
  );
  const item: MessageView = {
    kind: "message",
    id: messageId,
    chatId,
    n,
    at,
    from: memberId,
    text,
    gone: null,
    editedAt: null,
    hidden: false,
    silent,
    replyTo: null,
    mentions: [],
    files: [],
    card: null,
    poll: null,
    reactions: [],
  };
  tellChat(chatId, at, () => ({ type: "message", item }), connection);
  return sent(n, at);
}

/** Sending a message, and passing it on. */
export default { name: "sending", commands: { send } } satisfies Part;
