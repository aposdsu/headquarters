import type { Chapter } from "./part.ts";
import { knowsOf } from "./unseen.ts";
import { chatFor } from "./view.ts";
import type { Visible } from "./visible.ts";

/**
 * Keeps that someone has read this far, and shows it on all their tabs, unless
 * it's a new chat they have open and don't know of yet.
 */
export function markRead(chapter: Chapter, place: Visible, n: number): void {
  const { memberId, chatId } = place;
  chapter.sql.exec(
    "UPDATE seats SET read_n = ? WHERE member_id = ? AND chat_id = ?",
    n,
    memberId,
    chatId,
  );
  if (!knowsOf(chapter.sql, place)) return;
  chapter.tell(memberId, {
    type: "changed",
    chatId,
    messages: [],
    chat: chatFor(chapter, { ...place, readTo: n }),
    people: null,
  });
}
