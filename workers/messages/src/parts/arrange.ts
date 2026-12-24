import { LIMITS, type CommandOf } from "../../../../lib/messages/contract.ts";
import { newestNumber } from "../numbers.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import { markRead } from "../read.ts";
import { isClosed } from "../restoring.ts";
import { chatFor, isArchived, unreadIn } from "../view.ts";
import { FOR_GOOD, isMuted, visible, type Visible } from "../visible.ts";

const HOUR = 60 * 60_000;
/** Until 8 in the morning tomorrow is 32 hours at most, or 33 as the clocks change. */
const LONGEST_MUTE = 48 * HOUR;

/** Shows a chat as it is now on all the tabs of the one person it changed for. */
function show(chapter: Chapter, { memberId, chatId }: Visible): void {
  const place = visible(chapter.sql, memberId, chatId)!;
  chapter.tell(memberId, {
    type: "changed",
    chatId,
    messages: [],
    chat: chatFor(chapter, place),
    people: null,
  });
}

/** Changes someone's own place in a chat. The columns are this file's, never sent. */
export function arrange(
  chapter: Chapter,
  place: Visible,
  columns: Record<string, number | null>,
): void {
  chapter.sql.exec(
    `UPDATE seats SET ${Object.keys(columns)
      .map((column) => `${column} = ?`)
      .join(", ")} WHERE member_id = ? AND chat_id = ?`,
    ...Object.values(columns),
    place.memberId,
    place.chatId,
  );
  show(chapter, place);
}

function pinChat(
  chapter: Chapter,
  { place }: From<"pin-chat">,
  { pinned }: CommandOf<"pin-chat">,
): void {
  const { pinnedAt, archivedN } = place.arranged;
  if (!pinned) {
    if (pinnedAt !== null) arrange(chapter, place, { pinned_at: null });
    return;
  }
  if (pinnedAt !== null) return;
  const { count } = chapter.sql
    .exec<{ count: number }>(
      // One they left is off their list, and so is its pin.
      `SELECT COUNT(*) AS count FROM seats
       WHERE member_id = ? AND pinned_at IS NOT NULL AND left_how IS NOT 'left'`,
      place.memberId,
    )
    .one();
  if (count >= LIMITS.pinnedChats) throw new Refused("pinned-chats-full");
  arrange(chapter, place, {
    pinned_at: Date.now(),
    ...(archivedN !== null && { archived_n: null }),
  });
}

function mute(
  chapter: Chapter,
  { place }: From<"mute">,
  { until, mentions }: CommandOf<"mute">,
): void {
  const now = Date.now();
  const { arranged } = place;
  if (typeof until === "number" && until > now + LONGEST_MUTE)
    throw new Refused("bad-request");
  const ends = until === "for-good" ? FOR_GOOD : until;
  const on = ends !== null && ends > now;
  if (!on && !isMuted(arranged)) return;
  arrange(chapter, place, {
    // A mute ended by hand ends now, so what came during it is never pushed.
    muted_until: on ? ends : now,
    mentions_through: mentions ? 1 : 0,
    // Muting keeps an archived chat there, so one that's back has to stay back.
    ...(arranged.archivedN !== null &&
      !isArchived(chapter.sql, place) && { archived_n: null }),
  });
}

function archive(
  chapter: Chapter,
  { place }: From<"archive">,
  { archived }: CommandOf<"archive">,
): void {
  const is = isArchived(chapter.sql, place);
  if (archived === is) return;
  arrange(
    chapter,
    place,
    archived
      ? {
          archived_n: newestNumber(chapter.sql, place.chatId),
          pinned_at: null,
        }
      : { archived_n: null },
  );
}

function deleteChat(chapter: Chapter, { place }: From<"delete-chat">): void {
  const newest = newestNumber(chapter.sql, place.chatId);
  if (place.arranged.clearedN === newest) return;
  arrange(chapter, place, {
    // Nothing is erased: the others still have it, and so has a report. How far
    // they've read stays as it was, because the others are told of it.
    cleared_n: newest,
    push_step: 0,
    marked_unread: 0,
    pinned_at: null,
    archived_n: null,
  });
}

function mark(
  chapter: Chapter,
  { memberId }: From<"mark">,
  { chatIds, unread, upTo }: CommandOf<"mark">,
): void {
  const { sql } = chapter;
  for (const chatId of new Set(chatIds)) {
    const place = visible(sql, memberId, chatId);
    if (!place || isClosed(sql, chatId)) continue;
    const { markedUnread } = place.arranged;
    if (unread) {
      if (!markedUnread && unreadIn(sql, place, 1).count === 0)
        arrange(chapter, place, { marked_unread: 1 });
      continue;
    }
    const [last] = sql.exec<{ n: number }>(
      `SELECT n FROM messages WHERE ${place.where} AND sent_at <= ?
       ORDER BY n DESC LIMIT 1`,
      ...place.values({ after: place.readTo }),
      upTo,
    );
    if (last || markedUnread) markRead(chapter, place, last?.n ?? place.readTo);
  }
}

/** What someone does to a chat on their own list. Nobody else is told of it. */
export default {
  name: "arrange",
  commands: {
    "pin-chat": pinChat,
    mute,
    archive,
    "delete-chat": deleteChat,
    mark,
  },
} satisfies Part;
