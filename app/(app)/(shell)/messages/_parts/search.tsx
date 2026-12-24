import { Search } from "lucide-react";
import type { ScreenPart } from "../part";
import { Media } from "../searching/media";
import { openSearch, SEARCH, start } from "../searching/model";
import { SearchChat, WayBack } from "../searching/search";

/** Finding something in one chat: its words, and its photos, links and files. */
export default {
  start,
  covers: { sheet: SEARCH, Show: SearchChat },
  UnderHeader: WayBack,
  pageActions: ({ chat, model, nav }) => [
    {
      order: 10,
      label: "Search",
      icon: Search,
      choose: () => openSearch(model, nav, chat.chatId),
    },
  ],
  pageTabs: [{ order: 20, name: "Media", Show: Media }],
} satisfies ScreenPart;
