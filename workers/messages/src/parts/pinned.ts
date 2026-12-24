import type { CommandOf } from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { isGone, messageFor, unpin } from "../changing.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import { showChat } from "../unseen.ts";
import { lookOf } from "../view.ts";
import { asked } from "./sending.ts";
import { saveLine } from "./states.ts";

function pin(
  chapter: Chapter,
  { memberId, place }: From<"pin">,
  { chatId, messageId, undo = false, again = false }: CommandOf<"pin">,
): void {
  const { sql } = chapter;
  if (messageId !== null && !undo && isGone(messageFor(sql, place, messageId)))
    throw new Refused("gone");
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "pin");
  if (why) throw new Refused(why);
  const { pinnedId } = lookOf(sql, chatId)!;
  if (again && pinnedId !== null) return;
  const isPinned = pinnedId === messageId;
  if (isPinned !== undo || (undo && messageId === null)) return;

  if (undo)
    sql.exec(
      `UPDATE chats SET replaced_pin = NULL, pinned_message = (
         SELECT id FROM messages WHERE id = replaced_pin AND chat_id = chats.id
           AND deleted_at IS NULL AND removed_at IS NULL)
       WHERE id = ?`,
      chatId,
    );
  else
    sql.exec(
      `UPDATE chats SET pinned_message = ?1,
         replaced_pin = CASE WHEN ?1 IS NULL THEN NULL ELSE pinned_message END
       WHERE id = ?2`,
      messageId,
      chatId,
    );
  if (chat.kind !== "direct")
    saveLine(chapter, chatId, {
      key: crypto.randomUUID(),
      at: Date.now(),
      byMemberId: memberId,
      // The same whatever is pinned again: they may not know there was one.
      what: messageId === null || undo ? "unpinned" : "pinned",
    });
  showChat(chapter, chatId, ({ seat }) => seat.inChat, { withPeople: false });
}

/** The one message pinned in a chat. Only its id is kept, and each person is shown it only if they may read it. */
export default {
  name: "pinned",
  steps: {
    "pinned-message": "ALTER TABLE chats ADD COLUMN pinned_message TEXT",
    // The one it took the place of, for an undo.
    "replaced-pin": "ALTER TABLE chats ADD COLUMN replaced_pin TEXT",
  },
  commands: { pin },
  erased: {
    message: ({ sql }, chatId, messageId) => unpin(sql, chatId, messageId),
  },
} satisfies Part;
