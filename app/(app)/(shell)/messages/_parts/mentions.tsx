"use client";

import { TYPE } from "@/components/ui/type";
import type { PersonView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { PersonPhoto } from "../chat-photo";
import { useMessages } from "../context";
import { MentionButton } from "../mentioning/button";
import {
  matching,
  mentionable,
  mentionsFor,
  pickedPlaces,
  typingAt,
} from "../mentioning/model";
import type { ScreenPart } from "../part";
import { shortName } from "../words";

// Mentioning people in a group, and knowing who mentioned you.

/** How many people are listed: another letter finds the rest. */
const MOST = 50;

function Name({
  person: { memberId, name },
  twin,
}: {
  person: PersonView;
  /** Someone else listed has the same name. */
  twin: boolean;
}) {
  const { people } = useMessages();
  const detail = twin && people?.get(memberId)?.detail;
  return (
    <>
      <PersonPhoto memberId={memberId} size="message" />
      <span className="grid min-w-0">
        <span className="truncate font-semibold">{name}</span>
        {detail && (
          <span className={cn("truncate text-fg-muted", TYPE.small)}>
            {detail}
          </span>
        )}
      </span>
    </>
  );
}

export default {
  completes({ chat, model, text, caret }) {
    const { chatId } = chat;
    const typing = typingAt(text, caret);
    if (!typing) return null;
    const found = matching(mentionable(model.state, chatId), typing.words);
    if (found.length === 0) return null;
    return {
      // Placeholder words, until the design has some for a screen reader.
      label: "People to mention",
      says: `${found.length} ${found.length === 1 ? "person" : "people"} to mention`,
      from: typing.from,
      choices: found.slice(0, MOST).map((person) => ({
        key: person.memberId,
        words: `@${person.name}`,
        shows: (
          <Name
            person={person}
            twin={found.some(
              (one) => one !== person && one.name === person.name,
            )}
          />
        ),
        chosen: () => model.pick(chatId, person),
      })),
    };
  },
  completed: ({ chat, model }) => pickedPlaces(model.state, chat.chatId),
  sendsWith({ chat, model, text }) {
    const mentions = mentionsFor(model.state, chat.chatId, text);
    return mentions.length > 0 ? { mentions } : null;
  },
  OverMessages: MentionButton,
  rowSays: {
    order: 60,
    says({ chat: { chatId, first, you }, model, nameOf }) {
      const { mentionedBy: by } = you;
      if (!by || model.state.you?.blocked.includes(by)) return null;
      const names = first.map((person) => person.name);
      const name = shortName(nameOf(by, chatId), names);
      return { words: `${name} mentioned you`, tone: "strong" };
    },
  },
} satisfies ScreenPart;
