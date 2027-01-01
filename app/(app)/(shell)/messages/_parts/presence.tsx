"use client";

import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { PersonPhoto } from "../chat-photo";
import { useMessages, useModel } from "../context";
import type { State } from "../model";
import type { ScreenPart } from "../part";
import {
  everyoneTyping,
  followPresence,
  isOnline,
  isSmall,
  onlineBesides,
  readersOfLast,
} from "../presence/model";
import { OnlineDot } from "../presence/online";
import { firstName, isYourself, shortName } from "../words";

// Who's online, who's typing, and who has seen this member's last message.

/** Photos under a message before the rest are counted. */
const SHOWN = 3;

function Seen({ chat }: { chat: ChatView }) {
  const { nameOf, showSheet } = useMessages();
  // Everything it goes by is in the model, and any of it can change.
  const state = useModel((all) => all);
  const readers = readersOfLast(state, chat);
  if (readers.length === 0) return null;
  const place = "flex items-center justify-end px-3.5 pt-2 pb-1 text-fg-muted";
  if (chat.kind === "direct")
    return <p className={cn(place, TYPE.small)}>Seen</p>;
  const names = readers.map((id) => nameOf(id, chat.chatId));
  const more = readers.length - SHOWN;
  return (
    <div className={cn(place, TYPE.small)}>
      <button
        type="button"
        aria-label={`Seen by ${names.join(", ")}`}
        aria-haspopup="dialog"
        onClick={() =>
          showSheet({
            title: "Seen by",
            body: (
              <ul className="pb-2">
                {readers.map((id, i) => (
                  <li key={id} className="flex min-h-14 items-center gap-3">
                    <PersonPhoto memberId={id} size="header" />
                    <span className="min-w-0 truncate">{names[i]}</span>
                  </li>
                ))}
              </ul>
            ),
          })
        }
        className="relative flex items-center gap-0.75 rounded-full before:absolute before:-inset-x-3 before:-inset-y-3.5"
      >
        {readers.slice(0, SHOWN).map((id) => (
          <PersonPhoto key={id} memberId={id} size="seen" />
        ))}
        {more > 0 && <span className="tabular-nums">+{more}</span>}
      </button>
    </div>
  );
}

const DOT =
  "size-1.75 rounded-full bg-fg-muted motion-safe:animate-[typing-dot_1.2s_infinite]";

function Typing({ chat }: { chat: ChatView }) {
  const { nameOf } = useMessages();
  const typing = useModel(everyoneTyping);
  if (!isSmall(chat) || !chat.you.inChat) return null;
  return typing
    .filter((one) => one.chatId === chat.chatId)
    .map(({ memberId }) => (
      <div key={memberId} className="mt-3 flex items-end gap-2 px-3">
        {chat.kind !== "direct" && (
          <PersonPhoto memberId={memberId} size="message" />
        )}
        <span
          role="img"
          aria-label={`${firstName(nameOf(memberId, chat.chatId))} is typing`}
          className="flex gap-1 rounded-[1.1875rem] bg-control-hover px-3.5 py-3.25"
        >
          <span className={DOT} />
          <span className={cn(DOT, "[animation-delay:150ms]")} />
          <span className={cn(DOT, "[animation-delay:300ms]")} />
        </span>
      </div>
    ));
}

function AfterMessages({ chat }: { chat: ChatView }) {
  return (
    <>
      <Seen chat={chat} />
      <Typing chat={chat} />
    </>
  );
}

/** "typing…", or "Grace is typing…" in a group when this tab knows who that is. */
function typingSays(state: State, chat: ChatView): string | null {
  if (!isSmall(chat) || !chat.you.inChat) return null;
  const who = everyoneTyping(state).find((one) => one.chatId === chat.chatId);
  if (!who) return null;
  const people = [...(state.rooms[chat.chatId]?.people ?? []), ...chat.first];
  const person = people.find((one) => one.memberId === who.memberId);
  if (chat.kind === "direct" || !person) return "typing…";
  const names = people.map((one) => one.name);
  return `${shortName(person.name, names)} is typing…`;
}

export default {
  start: followPresence,
  AfterMessages,
  OnPhoto: OnlineDot,
  headerSays: ({ chat, model }) =>
    chat.kind === "direct" &&
    !isYourself(chat) &&
    chat.first[0] &&
    isOnline(model.state, chat.first[0].memberId)
      ? "Online"
      : null,
  besidePeople({ chat, model }) {
    // An event's line has its date instead.
    if (chat.kind === "event" || !isSmall(chat)) return null;
    const online = onlineBesides(model.state, chat.chatId);
    return online > 0 ? `${online} online` : null;
  },
  rowSays: {
    order: 15,
    says({ chat, model }) {
      const words = typingSays(model.state, chat);
      return words ? { words } : null;
    },
  },
} satisfies ScreenPart;
