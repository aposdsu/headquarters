import type { Audience } from "@/lib/audience";
import type { ActionResult } from "@/server/actions/define";
import type {
  AudienceChoices,
  ChapterChatRow,
  ChapterChatSettings,
} from "@/server/messages/chapter-chats";
import { answered, changed } from "../answers";
import type { Changed } from "../service";
import {
  bringBackChat,
  changeWhoChatIsFor,
  chatChoices,
  chatSettings,
  deleteChat,
  everyChapterChat,
  letNewPeopleSeeEarlier,
  makeChat,
  saveChatDetails,
  whatChatIsFor,
} from "./actions";

/** What the chapter's chats need from HQ. Every read throws when it isn't answered. */
export type ChapterChats = {
  /** Whether the member holds "Manage chapter chats". */
  manages: boolean;
  /** What a chat can be for: a new one, or this one. */
  choices: (chatId?: string) => Promise<AudienceChoices>;
  /** Every one there is. */
  list: () => Promise<ChapterChatRow[]>;
  settings: (chatId: string) => Promise<ChapterChatSettings>;
  /** What one is for by name, for the people in it. */
  isFor: (chatId: string) => Promise<string[]>;
  create: (
    chat: Audience & { id: string; name: string; adminMemberId?: string },
  ) => Promise<Changed>;
  setPeople: (chatId: string, audience: Audience) => Promise<Changed>;
  setEarlier: (chatId: string, on: boolean) => Promise<Changed>;
  remove: (chatId: string) => Promise<Changed>;
  bringBack: (chatId: string) => Promise<Changed>;
  saveDetails: (
    chatId: string,
    details: { name: string; description: string },
  ) => Promise<Changed>;
};

async function read<T>(action: Promise<ActionResult<T>>): Promise<T> {
  const result = await answered(action);
  if (!result?.ok) throw new Error("HQ didn't answer about a chapter chat.");
  return result.data;
}

export const chapterChats = (manages: boolean): ChapterChats => ({
  manages,
  choices: (chatId) => read(chatChoices({ chatId })),
  list: () => read(everyChapterChat()),
  settings: (chatId) => read(chatSettings({ chatId })),
  isFor: (chatId) => read(whatChatIsFor({ chatId })),
  create: (chat) => changed(makeChat(chat)),
  setPeople: (chatId, audience) =>
    changed(changeWhoChatIsFor({ chatId, ...audience })),
  setEarlier: (chatId, on) => changed(letNewPeopleSeeEarlier({ chatId, on })),
  remove: (chatId) => changed(deleteChat({ chatId })),
  bringBack: (chatId) => changed(bringBackChat({ chatId })),
  saveDetails: (chatId, details) =>
    changed(saveChatDetails({ chatId, ...details })),
});
