import { z } from "zod";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { canSeeEvent, getEvent } from "../events.ts";
import { isOn } from "../features/check.ts";
import { joinChatOf } from "../messages/event-chats.ts";
import { tellNow } from "../messages/jobs.ts";
import { chatJobKey } from "../messages/queue.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Action,
} from "./define.ts";

// Joining an event's chat, which people do themselves once they've signed up.
// Leaving one is `leave`, as for a group. Neither writes an audit entry,
// because that would show officers who talks to whom.

const join = defineAction({
  name: "messages.join-event-chat",
  input: z.object({ eventId: z.uuid() }),
  // Someone signed up, or who runs the event; checked below.
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    const event = (await isOn(tx, "events", access))
      ? await getEvent(tx, input.eventId)
      : null;
    if (!event || event.suggestion || !canSeeEvent(access, event))
      throw new NotFound("That event");
    const joined = await joinChatOf(tx, event.id, actor.memberId);
    switch (joined.is) {
      case "no-chat":
        throw new NotFound("That chat");
      case "no-place":
        throw new Forbidden();
      case "full":
        // Placeholder copy, not yet worded by the designer.
        throw new InvalidInput(
          "chat-full",
          `This chat is full. A chat can have ${LIMITS.people} people.`,
        );
      case "in":
        return { chatId: joined.chat.id, job: chatJobKey(joined.chat) };
    }
  },
  audit: () => null,
});

/**
 * Puts the member in the event's chat. The service is told at once, so it's
 * there when they open it; if that fails, the job queued with it tells it again.
 */
export const joinEventChat: Action<{ chatId: string }> = async (
  db,
  actor,
  input,
) => {
  const result = await join(db, actor, input);
  if (!result.ok) return result;
  await tellNow(db, result.data.job);
  return { ok: true, data: { chatId: result.data.chatId } };
};
