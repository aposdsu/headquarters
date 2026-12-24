import { CalendarDays } from "lucide-react";
import { sent, writingIn } from "../event-cards/attach";
import { addressOf, EventInChat, eventOf } from "../event-cards/card";
import { EventAboveBox, ShareEvent } from "../event-cards/share";
import { eventsOffered } from "../event-cards/offered";
import { eventCards } from "../event-cards/store";
import { EventChatSettings } from "../event-cards/settings";
import type { ScreenPart, Tools } from "../part";

const choose = ({ showSheet }: Tools, chatId: string, search: string) =>
  showSheet({
    title: "Share an event",
    body: <ShareEvent chatId={chatId} search={search} />,
  });

const plus: ScreenPart["plus"] = [
  {
    order: 30,
    label: "Event",
    icon: CalendarDays,
    choose: ({ chat, ...tools }) => choose(tools, chat.chatId, ""),
  },
];
const commands: ScreenPart["commands"] = [
  {
    order: 30,
    name: "event",
    says: "Share an event",
    icon: CalendarDays,
    needs: "add",
    run: ({ chat, rest, ...tools }) => choose(tools, chat.chatId, rest.trim()),
  },
];

/** An event shared in a chat. */
export default {
  start(model) {
    // The list says an event's title once it's been read.
    let reads = 0;
    const stop = eventCards.subscribe(() => model.keep("events read", ++reads));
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
  // Read each time they're drawn, so neither offers what's switched off.
  get plus() {
    return eventsOffered() ? plus : undefined;
  },
  get commands() {
    return eventsOffered() ? commands : undefined;
  },
  AboveBox: EventAboveBox,
  pageTabs: [
    {
      order: 30,
      name: "Settings",
      has: (chat) => chat.kind === "event" && chat.you.inChat,
      Show: EventChatSettings,
    },
  ],
  sendsWith({ chat, model }) {
    const { attached } = writingIn(model.state, chat.chatId);
    return attached && { event: attached.id };
  },
  afterSend: ({ chat, model }) => sent(model, chat.chatId),
} satisfies ScreenPart;
