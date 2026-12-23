import { LIMITS, type CommandOf } from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { isGone, messageFor, tellChanged, tellGone } from "../changing.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import { itemsFor, type MessageRow } from "../view.ts";
import { asked } from "./sending.ts";

/** A deleted message is kept out of sight this long, in case someone reports it. */
const KEPT_MS = 14 * 24 * 60 * 60_000;

function edit(
  chapter: Chapter,
  { memberId, place }: From<"edit">,
  { chatId, messageId, text, mentions }: CommandOf<"edit">,
): void {
  const { sql } = chapter;
  const row = messageFor(sql, place, messageId);
  if (isGone(row)) throw new Refused("gone");
  if (row.sender_id !== memberId) throw new Refused("not-allowed");
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "write");
  if (why) throw new Refused(why);
  const now = Date.now();
  if (now > row.sent_at + LIMITS.editMs) throw new Refused("edit-too-late");
  // Refused and not left out: whoever saved it would think it was all there.
  if (mentions?.length) throw new Refused("bad-request");
  const [view] = itemsFor(chapter, place, [row]);
  if (view?.kind === "message") {
    // A poll's question is its text. A photo or a card can go without words.
    if (view.poll && text.length > LIMITS.pollQuestion)
      throw new Refused("too-long");
    const holds = !view.poll && (view.files.length > 0 || view.card);
    if (text.trim() === "" && !holds) throw new Refused("empty");
  }
  if (text === row.text) return;

  // Two in one millisecond are still two.
  sql.exec(
    `INSERT INTO earlier_wording (chat_id, message_id, at, member_id, text)
     VALUES (?1, ?2, MAX(?3, COALESCE(
       (SELECT MAX(at) + 1 FROM earlier_wording WHERE chat_id = ?1 AND message_id = ?2), 0)), ?4, ?5)`,
    chatId,
    messageId,
    now,
    memberId,
    row.text,
  );
  sql.exec(
    "UPDATE messages SET text = ?, edited_at = ? WHERE chat_id = ? AND n = ?",
    text,
    now,
    chatId,
    row.n,
  );
  tellChanged(chapter, chatId, { ...row, text, edited_at: now });
}

/** Your own, at any age, even where you can't write any more. */
function remove(
  chapter: Chapter,
  { memberId, place }: From<"delete">,
  { chatId, messageId }: CommandOf<"delete">,
): void {
  const { sql } = chapter;
  const row = messageFor(sql, place, messageId);
  if (row.sender_id !== memberId) throw new Refused("not-allowed");
  if (isGone(row)) return;
  const now = Date.now();
  sql.exec(
    "UPDATE messages SET deleted_at = ? WHERE chat_id = ? AND n = ?",
    now,
    chatId,
    row.n,
  );
  chapter.later(now + KEPT_MS, "erase-words", messageId);
  tellGone(chapter, chatId, { ...row, deleted_at: now });
}

/** Erases everything a deleted message said. Its row stays, so its place does. */
function eraseWords(chapter: Chapter, messageId: string): void {
  const { sql } = chapter;
  const [row] = sql.exec<{ chat_id: string } & Pick<MessageRow, "n">>(
    "SELECT chat_id, n FROM messages WHERE id = ?",
    messageId,
  );
  // Erased altogether since.
  if (!row) return;
  chapter.eraseKept(row.chat_id, messageId);
  sql.exec(
    `UPDATE messages SET text = NULL, mentions = NULL, card = NULL, poll = NULL
     WHERE chat_id = ? AND n = ?`,
    row.chat_id,
    row.n,
  );
}

/** Changing your own message's words for 5 minutes, and deleting it at any time. */
export default {
  name: "changes",
  steps: {
    // What a message said before each edit, for reports only. No one else gets it.
    "earlier-wording": `CREATE TABLE earlier_wording (
      chat_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      member_id TEXT NOT NULL,
      text TEXT,
      PRIMARY KEY (chat_id, message_id, at)
    ) WITHOUT ROWID`,
  },
  commands: { edit, delete: remove },
  due: { "erase-words": eraseWords },
  erased: {
    message: ({ sql }, chatId, messageId) =>
      void sql.exec(
        "DELETE FROM earlier_wording WHERE chat_id = ? AND message_id = ?",
        chatId,
        messageId,
      ),
    member: ({ sql }, memberId) =>
      void sql.exec(
        "DELETE FROM earlier_wording WHERE member_id = ?",
        memberId,
      ),
    chat: ({ sql }, chatId) =>
      void sql.exec("DELETE FROM earlier_wording WHERE chat_id = ?", chatId),
  },
} satisfies Part;
