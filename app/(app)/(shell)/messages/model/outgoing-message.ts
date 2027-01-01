import type { ChatItem, MessageView } from "@/lib/messages/shapes";
import { knownFile } from "../files/known";
import { quoteOf } from "@/lib/messages/quote";
import { type State, type Unsent } from "./model-state.ts";

/**
 * A message as its sender sees it, from what they sent: while it's on its way,
 * and once the service has it.
 */
export function asSent(
  { id, chatId, text, extras, files = [], at: writtenAt }: Unsent,
  from: string,
  items: readonly ChatItem[] = [],
  // After everything else, until the service gives it its place.
  { n, at }: { n: number; at: number } = {
    n: Number.MAX_SAFE_INTEGER,
    at: writtenAt,
  },
): MessageView {
  const { event, poll, replyTo, mentions = [], silent = false } = extras;
  const quoted = items.find((item) => item.id === replyTo);
  return {
    kind: "message",
    id,
    chatId,
    n,
    at,
    from,
    text,
    gone: null,
    editedAt: null,
    hidden: false,
    silent,
    mentions,
    files: files.map((file) => knownFile(file.id) ?? file),
    reactions: [],
    card: event ? { kind: "event", eventId: event } : null,
    poll: poll
      ? {
          options: poll.options.map((option) => ({ text: option, votes: 0 })),
          many: poll.many,
          voters: 0,
          yours: [],
          endedAt: null,
        }
      : null,
    replyTo: !replyTo
      ? null
      : quoted?.kind === "message"
        ? quoteOf(quoted)
        : { state: "earlier", messageId: replyTo },
  };
}

/** A message with its quote as the message it answers is now, if that changed. */
export function withQuote(
  item: ChatItem,
  changed: ReadonlyMap<string, MessageView>,
): ChatItem {
  if (item.kind !== "message" || !item.replyTo) return item;
  const original = changed.get(item.replyTo.messageId);
  return original ? { ...item, replyTo: quoteOf(original) } : item;
}

/** Chats as they're listed: pinned ones first, then the latest message first. */
export function inOrder(
  ids: readonly string[],
  chats: State["chats"],
): string[] {
  const pinned = (id: string) => chats[id]?.you.pinnedAt ?? 0;
  return ids
    .filter((id) => chats[id])
    .sort(
      (a, b) =>
        pinned(b) - pinned(a) ||
        chats[b]!.movedAt - chats[a]!.movedAt ||
        (a < b ? -1 : 1),
    );
}
