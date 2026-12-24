import { Shield } from "lucide-react";
import {
  ChapterSettings,
  EveryChat,
  hasSettings,
  NewChat,
  WhatItIsFor,
} from "../chapter/on-page";
import type { ScreenPart } from "../part";

/** The chapter's chats, whose people follow HQ's groups, positions and account types. */
export default {
  pageTabs: [
    {
      order: 5,
      name: "People",
      has: (chat) => chat.kind === "chapter" && chat.you.inChat,
      Show: WhatItIsFor,
    },
    { order: 30, name: "Settings", has: hasSettings, Show: ChapterSettings },
  ],
  newMessage: ({ service, showSheet }) =>
    service?.chapter?.manages
      ? [
          {
            order: 10,
            label: "New chapter chat",
            note: "For a committee, a position or the whole chapter",
            icon: Shield,
            choose: () => showSheet({ Whole: NewChat }),
          },
        ]
      : [],
  settings: ({ service, showSheet }) =>
    service?.chapter?.manages
      ? [
          {
            order: 10,
            label: "Chapter chats",
            note: "Make one, or change who can do what",
            icon: Shield,
            choose: () => showSheet({ Whole: EveryChat }),
          },
        ]
      : [],
} satisfies ScreenPart;
