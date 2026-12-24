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
  { chatId, messageId }: CommandOf<"pin">,
): void {
  const { sql } = chapter;
  if (messageId !== null && isGone(messageFor(sql, place, messageId)))
    throw new Refused("gone");
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "pin");
  if (why) throw new Refused(why);
  if (lookOf(sql, chatId)!.pinnedId === messageId) return;

  sql.exec(
    "UPDATE chats SET pinned_message = ? WHERE id = ?",
    messageId,
    chatId,
  );
  if (chat.kind !== "direct")
    saveLine(chapter, chatId, {
      key: crypto.randomUUID(),
      at: Date.now(),
      byMemberId: memberId,
      what: messageId === null ? "unpinned" : "pinned",
    });
  showChat(chapter, chatId, ({ seat }) => seat.inChat, { withPeople: false });
}

/** The one message pinned in a chat. Only its id is kept, and each person is shown it only if they may read it. */
export default {
  name: "pinned",
  steps: {
    "pinned-message": "ALTER TABLE chats ADD COLUMN pinned_message TEXT",
  },
  commands: { pin },
  erased: {
    message: ({ sql }, chatId, messageId) => unpin(sql, chatId, messageId),
  },
} satisfies Part;
