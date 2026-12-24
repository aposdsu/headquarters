import type { CallBody, CommandOf } from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { hideMessage, isGone, messageFor } from "../changing.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import { asked } from "./sending.ts";

const TELL_HQ = "removed";

/**
 * Someone else's message in a chapter chat, for whoever its settings let. The
 * people in the chat are told only that it was removed. Who did it goes to HQ
 * for the audit log, and is kept in `due` alone until HQ has it: nothing a chat
 * is read from holds it.
 */
function remove(
  chapter: Chapter,
  { memberId, place }: From<"remove">,
  { chatId, messageId }: CommandOf<"remove">,
): void {
  const { sql, later } = chapter;
  const row = messageFor(sql, place, messageId);
  // Their own is deleted, which puts nobody in the audit log.
  if (row.sender_id === memberId) throw new Refused("not-allowed");
  const { person, chat } = asked(sql, place);
  const why = whyNot(person, chat, "remove");
  if (why) throw new Refused(why);
  if (isGone(row)) return;
  hideMessage(chapter, chatId, row, "removed_at");
  const at = Date.now();
  const removal: CallBody<"removed"> = {
    key: crypto.randomUUID(),
    chatId,
    byMemberId: memberId,
    at,
  };
  later(at, TELL_HQ, JSON.stringify(removal));
}

/** Removing someone else's message in a chapter chat. */
export default {
  name: "remove",
  commands: { remove },
  due: {
    // The same key each time, so HQ writes one entry however often it's asked.
    [TELL_HQ]: async ({ askHq }, removal) => {
      await askHq("removed", JSON.parse(removal) as CallBody<"removed">);
    },
  },
} satisfies Part;
