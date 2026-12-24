import type { Chapter, Part } from "../part.ts";
import { spaceUsed } from "../storage.ts";
import { knowsOf, showChat } from "../unseen.ts";
import type { Kept } from "../visible.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How long a message is kept: 12 months. */
export const KEPT = 365 * DAY;
/** Longer than the 30 days that a copy to restore from can reach back. */
const MARK_KEPT = 60 * DAY;

/**
 * Rows written are what the free plan runs out of first, so what can be a lot
 * is erased this many messages at a time.
 */
const AT_ONCE = 500;
/** What's left of a deleted chat waits longer: nobody can reach it by then. */
const CHAT_EVERY = HOUR;

const OLD = "old-messages";
const CHAT = "rest-of-chat";

/** Erases messages of one chat, with all that any part keeps of them. */
export function eraseMessages(
  { sql, eraseKept }: Chapter,
  chatId: string,
  messages: readonly { n: number; id: string }[],
): void {
  for (const { n, id } of messages) {
    eraseKept(chatId, id);
    sql.exec("DELETE FROM messages WHERE chat_id = ? AND n = ?", chatId, n);
  }
}

/** Erases a chat's oldest messages from before a time. Answers how many. */
function eraseOldest(
  chapter: Chapter,
  chatId: string,
  before: number,
  most: number,
): number {
  const old: { n: number; id: string }[] = [];
  for (const { n, id, sent_at } of chapter.sql.exec<{
    n: number;
    id: string;
    sent_at: number;
  }>(
    "SELECT n, id, sent_at FROM messages WHERE chat_id = ? ORDER BY n LIMIT ?",
    chatId,
    most,
  )) {
    // They're in the order they were sent, so the first newer one ends it, and
    // a chat with nothing old costs one row read.
    if (sent_at >= before) break;
    old.push({ n, id });
  }
  eraseMessages(chapter, chatId, old);
  return old.length;
}

/** Erases what has turned 12 months old, and the marks kept long enough. */
function eraseOld(chapter: Chapter): void {
  const { sql, later } = chapter;
  const now = Date.now();
  // Noted first and at fixed times, so a run that stops partway, or comes
  // twice, leaves one next time and not two.
  later((Math.floor(now / DAY) + 1) * DAY, OLD, "");
  sql.exec("DELETE FROM erased_members WHERE at < ?", now - MARK_KEPT);
  sql.exec("DELETE FROM erased_chats WHERE at < ?", now - MARK_KEPT);
  sql.exec("DELETE FROM gone_messages WHERE at < ?", now - MARK_KEPT);
  let left = AT_ONCE;
  const chats = sql.exec<{ id: string }>("SELECT id FROM chats").toArray();
  for (const { id } of chats) {
    left -= eraseOldest(chapter, id, now - KEPT, left);
    if (left === 0) {
      later((Math.floor(now / MINUTE) + 1) * MINUTE, OLD, "");
      return;
    }
  }
}

/** Erases the next of a deleted chat's messages, then what's kept of the chat. */
function eraseRest(chapter: Chapter, chatId: string): void {
  if (eraseOldest(chapter, chatId, Infinity, AT_ONCE) === AT_ONCE)
    chapter.later(
      (Math.floor(Date.now() / CHAT_EVERY) + 1) * CHAT_EVERY,
      CHAT,
      chatId,
    );
  else chapter.eraseKeptOfChat(chatId);
}

/** Erases a chat. Nobody can read it from now on, however much is left of it. */
function deleteChat(chapter: Chapter, chatId: string): { ok: true } {
  const { sql } = chapter;
  sql.exec(
    "INSERT INTO erased_chats (chat_id, at) VALUES (?, ?) ON CONFLICT DO NOTHING",
    chatId,
    Date.now(),
  );
  sql.exec("DELETE FROM seats WHERE chat_id = ?", chatId);
  sql.exec("DELETE FROM chats WHERE id = ?", chatId);
  eraseRest(chapter, chatId);
  return { ok: true };
}

/**
 * Takes someone out of how a chat looked to those who went while they were in
 * it: it names the first few people.
 */
function forgetInKept(sql: SqlStorage, chatId: string, memberId: string): void {
  const naming = sql
    .exec<{ member_id: string; kept: string }>(
      "SELECT member_id, kept FROM seats WHERE chat_id = ? AND instr(kept, ?) > 0",
      chatId,
      memberId,
    )
    .toArray();
  for (const { member_id, kept } of naming) {
    const look = JSON.parse(kept) as Kept;
    const first = look.first.filter((person) => person.memberId !== memberId);
    sql.exec(
      "UPDATE seats SET kept = ? WHERE chat_id = ? AND member_id = ?",
      JSON.stringify({ ...look, first } satisfies Kept),
      chatId,
      member_id,
    );
  }
}

/**
 * Erases an account, some of its messages at a time. Their place in a chat goes
 * once all they wrote there has, so the places left say what's still to do.
 */
function deleteMember(chapter: Chapter, memberId: string): { done: boolean } {
  const { sql, end } = chapter;
  const now = Date.now();
  sql.exec(
    "INSERT INTO erased_members (member_id, at) VALUES (?, ?) ON CONFLICT DO NOTHING",
    memberId,
    now,
  );
  sql.exec("DELETE FROM members WHERE id = ?", memberId);
  end(memberId, now);

  let left = AT_ONCE;
  const places = sql
    .exec<{ chat_id: string; after_n: number }>(
      "SELECT chat_id, after_n FROM seats WHERE member_id = ?",
      memberId,
    )
    .toArray();
  for (const { chat_id: chatId, after_n } of places) {
    const theirs = sql
      .exec<{ n: number; id: string }>(
        `SELECT n, id FROM messages
         WHERE chat_id = ? AND n > ? AND sender_id = ? ORDER BY n LIMIT ?`,
        chatId,
        after_n,
        memberId,
        left,
      )
      .toArray();
    eraseMessages(chapter, chatId, theirs);
    left -= theirs.length;
    if (left === 0) {
      // Where to carry on, so the next call doesn't read all of it again.
      sql.exec(
        "UPDATE seats SET after_n = ? WHERE member_id = ? AND chat_id = ?",
        theirs.at(-1)!.n,
        memberId,
        chatId,
      );
      return { done: false };
    }
    sql.exec(
      "DELETE FROM seats WHERE member_id = ? AND chat_id = ?",
      memberId,
      chatId,
    );
    forgetInKept(sql, chatId, memberId);
    showChat(chapter, chatId, (place) => knowsOf(sql, place), {
      withPeople: true,
    });
  }
  chapter.eraseKeptOfMember(memberId);
  return { done: true };
}

/** What's erased, and when: old messages, deleted accounts and deleted chats. */
export default {
  name: "retention",
  steps: {
    "erased-members": `CREATE TABLE erased_members (
      member_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL
    ) WITHOUT ROWID`,
    // The first of the daily runs, each of which notes the next.
    "first-run": `INSERT INTO due (at, kind, what)
      VALUES ((unixepoch() / 86400 + 1) * 86400000, '${OLD}', '')`,
    "erased-chats": `CREATE TABLE erased_chats (
      chat_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL
    ) WITHOUT ROWID`,
  },
  calls: {
    "delete-member": deleteMember,
    "delete-chat": deleteChat,
    "files-total": ({ sql }) => ({ bytes: spaceUsed(sql) }),
  },
  due: { [OLD]: eraseOld, [CHAT]: eraseRest },
} satisfies Part;
