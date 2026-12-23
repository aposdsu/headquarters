import {
  LIMITS,
  type ChatView,
  type CommandOf,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import type { Chapter, From, Part } from "../part.ts";
import { chatFor, youOf } from "../view.ts";
import { placesOf } from "../visible.ts";

/** The chats whose name, or the name of someone else in them, holds these words. */
function named(
  sql: SqlStorage,
  memberId: string,
  chats: readonly ChatView[],
  words: string,
): Set<string> {
  const holds = (name: string | null) =>
    name !== null && name.toLowerCase().includes(words);
  // The first few people are all that's known of a chat they're out of.
  const found = new Set(
    chats
      .filter(
        (chat) => holds(chat.name) || chat.first.some((p) => holds(p.name)),
      )
      .map((chat) => chat.chatId),
  );
  const people = sql.exec<{ chat_id: string; name: string }>(
    `SELECT theirs.chat_id, name FROM seats AS mine
     JOIN seats AS theirs ON theirs.chat_id = mine.chat_id AND theirs.here = 1
     JOIN members ON members.id = theirs.member_id
     WHERE mine.member_id = ?1 AND mine.here = 1 AND theirs.member_id <> ?1`,
    memberId,
  );
  for (const { chat_id, name } of people) if (holds(name)) found.add(chat_id);
  return found;
}

function list(
  chapter: Chapter,
  { memberId }: From<"list">,
  { requestId, after, only, search }: CommandOf<"list">,
): MessagesEvent {
  const { sql } = chapter;
  const all = placesOf(sql, memberId)
    // Leaving takes it off the list. Being removed doesn't.
    .filter((place) => place.leftHow !== "left")
    .map((place) => chatFor(chapter, place))
    .sort((a, b) => b.movedAt - a.movedAt || (a.chatId < b.chatId ? -1 : 1));
  const words = search?.trim().toLowerCase();
  const matching = words ? named(sql, memberId, all, words) : null;
  const shown = all.filter(
    (chat) =>
      (only !== "unread" || chat.you.unread > 0) &&
      (only !== "groups" || chat.kind !== "direct") &&
      (only !== "archived" || chat.you.archived) &&
      (matching === null || matching.has(chat.chatId)),
  );
  const from = after ? shown.findIndex((chat) => chat.chatId === after) + 1 : 0;
  const to = from + LIMITS.chatsAtATime;
  return {
    type: "list",
    requestId,
    you: youOf(sql, memberId),
    chats: shown.slice(from, to),
    more: to < shown.length,
    unread: all.filter((chat) => chat.you.unread > 0).length,
    archived: 0,
    archivedUnread: 0,
  };
}

/** Someone's chats, the latest first. */
export default { name: "lists", commands: { list } } satisfies Part;
