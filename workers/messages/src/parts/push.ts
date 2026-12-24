import type { CallAnswer } from "../../../../lib/messages/contract.ts";
import type { Part } from "../part.ts";
import { push, PUSH } from "../pushes.ts";
import { isClosed } from "../restoring.ts";
import { isArchived } from "../view.ts";
import { isMuted, mayUse, placesOf, type Visible } from "../visible.ts";

/** How many of a chat's unread messages are looked at for who wrote them. */
const MOST = 50;

/** The unread messages in a chat that someone would be emailed about, newest first. */
function toEmail(
  sql: SqlStorage,
  place: Visible,
): { sender_id: string; n: number; sent_at: number }[] {
  const { memberId, arranged, blocked, readTo, emailedTo } = place;
  if (!place.seat.inChat || isMuted(arranged)) return [];
  const found = sql
    .exec<{ sender_id: string; n: number; sent_at: number }>(
      `SELECT sender_id, n, sent_at FROM messages
       WHERE ${place.where} AND kind = 'message' AND silent = 0
         AND deleted_at IS NULL AND removed_at IS NULL
         AND sender_id <> ? AND sent_at > ?
         AND sender_id NOT IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (
           SELECT 1 FROM members WHERE id = sender_id AND may_send = 0)
       ORDER BY n DESC LIMIT ?`,
      ...place.values({ after: Math.max(readTo, emailedTo) }),
      memberId,
      // What was written while it was muted stays quiet once that has ended.
      arranged.mutedUntil ?? 0,
      JSON.stringify([...blocked]),
      MOST,
    )
    .toArray();
  // One that's closed for a restore is told of once it's open again.
  return found.length > 0 &&
    (isArchived(sql, place) || isClosed(sql, place.chatId))
    ? []
    : found;
}

function unread(
  sql: SqlStorage,
  memberId: string,
): CallAnswer<"unread">["members"] {
  if (!mayUse(sql, memberId)) return [];
  const chats = placesOf(sql, memberId)
    .map((place) => toEmail(sql, place))
    .filter((messages) => messages.length > 0);
  if (chats.length === 0) return [];
  const newestFirst = chats.flat().sort((a, b) => b.sent_at - a.sent_at);
  return [
    {
      memberId,
      chats: chats.length,
      from: [...new Set(newestFirst.map((one) => one.sender_id))],
      upTo: newestFirst[0]!.sent_at,
    },
  ];
}

/** Pushes for new messages, and who has unread ones for the morning email. */
export default {
  name: "push",
  due: { [PUSH]: push },
  calls: {
    unread: ({ sql }, _about, { memberIds }) => ({
      members: [...new Set(memberIds)].flatMap((id) => unread(sql, id)),
    }),
    "unread-emailed": ({ sql }, _about, { members }) => {
      for (const { memberId, upTo } of members)
        for (const place of placesOf(sql, memberId)) {
          const told = toEmail(sql, place).find((one) => one.sent_at <= upTo);
          if (told)
            sql.exec(
              "UPDATE seats SET emailed_n = ? WHERE member_id = ? AND chat_id = ?",
              told.n,
              memberId,
              place.chatId,
            );
        }
      return { ok: true };
    },
  },
} satisfies Part;
