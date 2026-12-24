import {
  LIMITS,
  type ChatView,
  type CommandOf,
  type EventOf,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import type { Chapter, From, Part } from "../part.ts";
import { sayWhosOnline } from "../presence.ts";
import { knowsOf } from "../unseen.ts";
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

/**
 * How many chats have something new, which is what the menu shows. Muted and
 * archived ones are left out of that, and archived ones have a count of their own.
 */
export function countsOf(
  chats: readonly Pick<ChatView, "you">[],
  now: number,
): Pick<
  EventOf<"list">,
  "unread" | "archived" | "archivedUnread" | "muteEnds"
> {
  const isNew = ({ you }: Pick<ChatView, "you">) =>
    you.unread > 0 || you.markedUnread;
  const isMuted = ({ you: { mutedUntil } }: Pick<ChatView, "you">) =>
    mutedUntil === "for-good" || (mutedUntil !== null && mutedUntil > now);
  const archived = chats.filter(({ you }) => you.archived);
  const ends = chats.flatMap(({ you: { mutedUntil } }) =>
    typeof mutedUntil === "number" && mutedUntil > now ? [mutedUntil] : [],
  );
  return {
    unread: chats.filter(
      (chat) => isNew(chat) && !isMuted(chat) && !chat.you.archived,
    ).length,
    archived: archived.length,
    archivedUnread: archived.filter(isNew).length,
    ...(ends.length > 0 && { muteEnds: Math.min(...ends) }),
  };
}

function list(
  chapter: Chapter,
  { memberId, connection }: From<"list">,
  { requestId, after, only, search }: CommandOf<"list">,
): MessagesEvent {
  const { sql } = chapter;
  const places = placesOf(sql, memberId);
  const all = places
    // Leaving takes it off the list. Being removed doesn't.
    .filter((place) => place.leftHow !== "left")
    .map((place) => ({ place, chat: chatFor(chapter, place) }))
    // With a message they can read, there's no need to ask.
    .filter(
      ({ place, chat }) =>
        !chat.you.deleted &&
        (chat.last?.kind === "message" || knowsOf(sql, place)),
    )
    .map(({ chat }) => chat)
    .sort(
      (a, b) =>
        (b.you.pinnedAt ?? 0) - (a.you.pinnedAt ?? 0) ||
        b.movedAt - a.movedAt ||
        (a.chatId < b.chatId ? -1 : 1),
    );
  const words = search?.trim().toLowerCase();
  const matching = words ? named(sql, memberId, all, words) : null;
  const shown = all.filter(
    (chat) =>
      (only !== "unread" || chat.you.unread > 0 || chat.you.markedUnread) &&
      (only !== "groups" || chat.kind !== "direct") &&
      // A search looks through the archived ones too.
      (words || chat.you.archived === (only === "archived")) &&
      (matching === null || matching.has(chat.chatId)),
  );
  const from = after ? shown.findIndex((chat) => chat.chatId === after) + 1 : 0;
  const to = from + LIMITS.chatsAtATime;
  // The list on its own: a page that has just opened hasn't been told yet.
  if (!after && !only && !words) sayWhosOnline(chapter, connection);
  return {
    type: "list",
    requestId,
    you: youOf(sql, memberId),
    chats: shown.slice(from, to),
    more: to < shown.length,
    // For a tab that was asleep when they deleted one. Read already, above.
    ...(!after && {
      cleared: places.flatMap(({ chatId, arranged: { clearedN } }) =>
        clearedN ? [{ chatId, upTo: clearedN }] : [],
      ),
    }),
    ...countsOf(all, Date.now()),
  };
}

/** Someone's chats: pinned ones, then the latest first. */
export default { name: "lists", commands: { list } } satisfies Part;
