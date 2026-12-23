import type { Chapter } from "./part.ts";
import { chatFor, peopleIn } from "./view.ts";
import { visible, type Visible } from "./visible.ts";

/**
 * Who started a chat that nobody has ever written in: until someone does, only
 * they know of it. Null for every other chat. An event's chat and a chapter chat
 * are known at once, and one whose messages have all been erased stays known.
 */
export function unseenChat(
  sql: SqlStorage,
  chatId: string,
): { startedBy: string | null } | null {
  const [chat] = sql.exec<{ started_by: string | null }>(
    `SELECT started_by FROM chats
     WHERE id = ?1 AND kind IN ('direct', 'group') AND written = 0
       AND NOT EXISTS (
         SELECT 1 FROM messages WHERE chat_id = ?1 AND kind = 'message'
       )`,
    chatId,
  );
  return chat ? { startedBy: chat.started_by } : null;
}

/**
 * Whether someone knows of a chat they are or were in. Someone who's out of a
 * one-to-one or a group never did when nobody wrote while they were in it, even
 * if someone has since.
 */
export function knowsOf(sql: SqlStorage, place: Visible): boolean {
  const { chatId, memberId, seat, where, values } = place;
  if (seat.inChat) {
    const unseen = unseenChat(sql, chatId);
    return !unseen || unseen.startedBy === memberId;
  }
  const [chat] = sql.exec<{ known: number }>(
    `SELECT kind NOT IN ('direct', 'group') OR started_by IS ? OR EXISTS (
       SELECT 1 FROM messages WHERE ${where} AND kind = 'message'
     ) AS known FROM chats WHERE id = ?`,
    memberId,
    ...values(),
    chatId,
  );
  return chat?.known === 1;
}

/** Shows a chat as it is now to those of the people with a tab open it's for. */
export function showChat(
  chapter: Chapter,
  chatId: string,
  isFor: (place: Visible) => boolean,
  { withPeople }: { withPeople: boolean },
): void {
  const { sql, connections, tell } = chapter;
  const people = withPeople ? peopleIn(sql, chatId) : null;
  const online = new Set(
    connections.all().map((one) => connections.attached(one).memberId),
  );
  for (const memberId of online) {
    const place = visible(sql, memberId, chatId);
    if (!place || !isFor(place)) continue;
    tell(memberId, {
      type: "changed",
      chatId,
      messages: [],
      chat: chatFor(chapter, place),
      // Someone who's out of it isn't told who's in it now.
      people: people && (place.seat.inChat ? people : []),
    });
  }
}
