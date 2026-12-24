import type { CallBody } from "../../../../lib/messages/contract.ts";
import { newestNumber } from "../numbers.ts";
import type { Chapter, Part } from "../part.ts";
import { isArchived } from "../view.ts";
import { visible } from "../visible.ts";
import { arrange } from "./arrange.ts";

/**
 * Moves chats to Archived for everyone who has them on their list and hasn't
 * pinned them. One archived already is left alone, so a repeat writes nothing.
 */
function archiveChats(
  chapter: Chapter,
  _about: string,
  { chatIds }: CallBody<"archive-chats">,
): { ok: true } {
  const { sql } = chapter;
  for (const chatId of new Set(chatIds)) {
    const newest = newestNumber(sql, chatId);
    const seats = sql
      .exec<{ member_id: string }>(
        `SELECT member_id FROM seats
         WHERE chat_id = ? AND pinned_at IS NULL AND left_how IS NOT 'left'`,
        chatId,
      )
      .toArray();
    for (const { member_id } of seats) {
      const place = visible(sql, member_id, chatId);
      if (place && !isArchived(sql, place))
        arrange(chapter, place, { archived_n: newest });
    }
  }
  return { ok: true };
}

/** The chats of events, which HQ puts away a week after. */
export default {
  name: "event-chats",
  calls: { "archive-chats": archiveChats },
} satisfies Part;
