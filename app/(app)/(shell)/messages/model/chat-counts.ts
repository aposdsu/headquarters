import type { ChatView } from "@/lib/messages/shapes";
import { type Only } from "./model-state.ts";

export function without<T>(all: Readonly<Record<string, T>>, key: string) {
  const rest = { ...all };
  delete rest[key];
  return rest;
}

export const isNew = ({ you }: ChatView) => you.unread > 0 || you.markedUnread;
/** Whether a chat adds to the count on the menu. */
export const counts = (chat: ChatView) =>
  isNew(chat) && chat.you.mutedUntil === null && !chat.you.archived;

/** Whether a chat is one of those a filter shows. */
export const belongs = (chat: ChatView, only: Only) =>
  !chat.you.deleted &&
  chat.you.archived === (only === "archived") &&
  (only !== "groups" || chat.kind !== "direct") &&
  (only !== "unread" || isNew(chat));
