"use client";

import { ChartColumn, CircleCheck } from "lucide-react";
import { may } from "@/lib/messages/may";
import type { ScreenPart } from "../part";
import { PollInChat } from "../polling/card";
import { endPoll } from "../polling/model";
import { openNewPoll } from "../polling/new-poll";
import { pollSays } from "../words";

/** Asking the chat a question with options to choose from. */
export default {
  plus: [
    {
      order: 40,
      label: "Poll",
      icon: ChartColumn,
      choose: ({ chat, showSheet }) => openNewPoll(showSheet, chat.chatId),
    },
  ],
  commands: [
    {
      order: 20,
      name: "poll",
      says: "Ask a question",
      icon: ChartColumn,
      needs: "add",
      run: ({ chat, rest, showSheet }) =>
        openNewPoll(showSheet, chat.chatId, rest.trim()),
    },
  ],
  holds: [
    {
      order: 20,
      place: "instead",
      has: (message) => message.poll !== null,
      Show: PollInChat,
    },
  ],
  says: (message) => (message.poll ? pollSays(message.text) : null),
  options: ({ chat, message, mine, model }) =>
    mine &&
    message.poll?.endedAt === null &&
    model.state.connection.is !== "paused" &&
    may(chat.you, chat, "write")
      ? [
          {
            order: 60,
            label: "End poll",
            icon: CircleCheck,
            choose: () => void endPoll(model, message),
          },
        ]
      : [],
} satisfies ScreenPart;
