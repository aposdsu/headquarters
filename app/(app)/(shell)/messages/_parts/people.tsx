import type { ScreenPart } from "../part";
import { AddPeople } from "../people/add";
import { PeopleInChat } from "../people/list";
import { GroupSettings } from "../people/settings";

/** Who's in a chat, and what members do with the groups they make. */
export default {
  pageTabs: [
    {
      order: 10,
      name: "People",
      has: (chat) => chat.kind !== "direct" && chat.you.inChat,
      Show: PeopleInChat,
    },
    {
      order: 30,
      name: "Settings",
      has: (chat) => chat.kind === "group" && chat.you.inChat,
      Show: GroupSettings,
    },
  ],
  insteadOfBox: ({ chat, showSheet }) =>
    chat.kind === "group" && chat.you.inChat && chat.size === 1
      ? {
          words: "Only you are in this group.",
          action: {
            label: "Add people",
            choose: () =>
              showSheet({ Whole: () => <AddPeople chatId={chat.chatId} /> }),
          },
        }
      : null,
} satisfies ScreenPart;
