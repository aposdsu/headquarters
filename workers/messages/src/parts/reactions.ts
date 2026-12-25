import type { CommandOf } from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { isGone, messageFor, tellChanged } from "../changing.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import { asked } from "./sending.ts";

function react(
  chapter: Chapter,
  { memberId, place }: From<"react">,
  { chatId, messageId, emoji }: CommandOf<"react">,
): void {
  const { sql } = chapter;
  const row = messageFor(sql, place, messageId);
  if (isGone(row)) throw new Refused("gone");
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "react");
  if (why) throw new Refused(why);

  const [before] = sql.exec<{ emoji: string }>(
    "SELECT emoji FROM reactions WHERE chat_id = ? AND message_id = ? AND member_id = ?",
    chatId,
    messageId,
    memberId,
  );
  if ((before?.emoji ?? null) === emoji) return;
  if (emoji === null) {
    sql.exec(
      "DELETE FROM reactions WHERE chat_id = ? AND message_id = ? AND member_id = ?",
      chatId,
      messageId,
      memberId,
    );
  } else {
    // Two in one millisecond still have an order.
    sql.exec(
      `INSERT INTO reactions (chat_id, message_id, member_id, emoji, at)
       VALUES (?1, ?2, ?3, ?4, MAX(?5, COALESCE(
         (SELECT MAX(at) + 1 FROM reactions WHERE chat_id = ?1 AND message_id = ?2), 0)))
       ON CONFLICT DO UPDATE SET emoji = excluded.emoji, at = excluded.at`,
      chatId,
      messageId,
      memberId,
      emoji,
      Date.now(),
    );
  }
  tellChanged(chapter, chatId, row);
}

/** One reaction from each person on a message. They never make a chat unread or move it. */
export default {
  name: "reactions",
  steps: {
    reactions: `CREATE TABLE reactions (
      chat_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (chat_id, message_id, member_id)
    ) WITHOUT ROWID`,
    // For erasing one person's, among everyone's.
    "reactions-by-member":
      "CREATE INDEX reactions_by_member ON reactions (member_id)",
  },
  commands: { react },
  fill({ sql }, { chatId, blocked, outSince }, messages, once) {
    const shown = new Map(
      messages.filter((one) => !one.gone).map((one) => [one.id, one]),
    );
    if (shown.size === 0) return;
    // Each as its own value: as one, SQLite reads a row more for each. A query
    // takes 100 at most, and no page has as many messages.
    const ids = [...shown.keys()];
    // Read once for everyone told of a change: who went before a reaction, and
    // who blocked whoever made it, is told apart below.
    const rows = once(`reactions ${chatId} ${ids.join()}`, () =>
      sql
        .exec<{
          message_id: string;
          member_id: string;
          emoji: string;
          at: number;
        }>(
          `SELECT message_id, member_id, emoji, at FROM reactions
           WHERE chat_id = ? AND message_id IN (${ids.map(() => "?").join()})
           ORDER BY at`,
          chatId,
          ...ids,
        )
        .toArray(),
    );
    const until = outSince ?? Number.MAX_SAFE_INTEGER;
    for (const { message_id, member_id, emoji, at } of rows) {
      if (at >= until || blocked.has(member_id)) continue;
      const { reactions } = shown.get(message_id)!;
      const same = reactions.find((one) => one.emoji === emoji);
      if (same) same.memberIds.push(member_id);
      else reactions.push({ emoji, memberIds: [member_id] });
    }
    // The most used first. Those used as much stay in the order they came.
    for (const { reactions } of shown.values())
      reactions.sort((a, b) => b.memberIds.length - a.memberIds.length);
  },
  erased: {
    message: ({ sql }, chatId, messageId) =>
      void sql.exec(
        "DELETE FROM reactions WHERE chat_id = ? AND message_id = ?",
        chatId,
        messageId,
      ),
    member: ({ sql }, memberId) =>
      void sql.exec("DELETE FROM reactions WHERE member_id = ?", memberId),
    chat: ({ sql }, chatId) =>
      void sql.exec("DELETE FROM reactions WHERE chat_id = ?", chatId),
  },
} satisfies Part;
