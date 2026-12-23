import { CalendarDays } from "lucide-react";
import { detachWhenSent } from "../event-cards/attach";
import { addressOf, EventInChat, eventOf } from "../event-cards/card";
import { EventAboveBox } from "../event-cards/share";
import { eventCards } from "../event-cards/store";
import type { ScreenPart } from "../part";

/** An event shared in a chat. */
export default {
  start(model) {
    const stop = detachWhenSent(model);
    return () => {
      stop();
      eventCards.clear();
    };
  },
  holds: [
    {
      order: 40,
      place: "under",
      has: (message) => eventOf(message) !== null,
      Show: EventInChat,
    },
  ],
  says(message) {
    const id = eventOf(message);
    if (!id || message.text.trim()) return null;
    // The link alone, for someone who can't see it and until it's been read.
    return eventCards.get(id)?.event?.title ?? addressOf(id);
  },
  plus: [
    {
      order: 30,
      label: "Event",
      icon: CalendarDays,
      choose: ({ chat }) =>
        eventCards.choose({ chatId: chat.chatId, search: "" }),
    },
  ],
  commands: [
    {
      order: 30,
      name: "event",
      says: "Share an event",
      icon: CalendarDays,
      needs: "add",
      run: ({ chat, rest }) =>
        eventCards.choose({ chatId: chat.chatId, search: rest.trim() }),
    },
  ],
  AboveBox: EventAboveBox,
  sendsWith({ chat }) {
    const attached = eventCards.attachedTo(chat.chatId);
    return attached && { event: attached.id };
  },
} satisfies ScreenPart;
