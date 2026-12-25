import { chargeWrite } from "./counting.ts";
import { unwrittenOf } from "./unwritten.ts";
import type { Chapter } from "./part.ts";
import { tellSeen } from "./presence.ts";
import { knowsOf } from "./unseen.ts";
import { chatFor, isArchived } from "./view.ts";
import type { Visible } from "./visible.ts";

/**
 * Keeps that someone has read this far, and shows it on all their tabs, unless
 * it's a new chat they have open and don't know of yet.
 */
export function markRead(chapter: Chapter, place: Visible, n: number): void {
  const { memberId, chatId } = place;
  // One that came back from Archived stays back, whatever is erased later.
  const arranged = {
    ...place.arranged,
    markedUnread: false,
    archivedN: isArchived(chapter.sql, place) ? place.arranged.archivedN : null,
  };
  // Written a moment later, with whatever else is read meanwhile, and only once
  // what this command did is kept.
  const unwritten = unwrittenOf(chapter.sql);
  if (unwritten) {
    chargeWrite(chapter.sql);
    chapter.afterKept(() =>
      unwritten.note(memberId, chatId, { n, archivedN: arranged.archivedN }),
    );
  } else
    chapter.sql.exec(
      `UPDATE seats SET read_n = ?, marked_unread = 0, archived_n = ?,
         push_step = 0
       WHERE member_id = ? AND chat_id = ?`,
      n,
      arranged.archivedN,
      memberId,
      chatId,
    );
  if (!knowsOf(chapter.sql, place)) return;
  chapter.tell(memberId, {
    type: "changed",
    chatId,
    messages: [],
    chat: chatFor(chapter, { ...place, readTo: n, arranged }),
    people: null,
  });
  if (n > place.readTo) tellSeen(chapter, { ...place, readTo: n });
}
