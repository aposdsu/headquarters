import type { ChatItem, MessageView } from "../contract.ts";
import { madeUpCard } from "../stand-in-links.ts";
import { websitesIn } from "../addresses.ts";
import { type Arranged, type Item, type Message } from "./stand-in-types.ts";

export const isChanged = (item: Item) =>
  item.kind === "message" &&
  (item.deleted ||
    item.editedAt !== null ||
    item.reactions.size > 0 ||
    item.votes.size > 0 ||
    item.pollEndedAt !== null ||
    item.plain === true);
/** What a new message has none of yet. */
export const unchanged = (): Pick<
  Message,
  "editedAt" | "earlier" | "deleted" | "reactions" | "votes" | "pollEndedAt"
> => ({
  editedAt: null,
  earlier: [],
  deleted: false,
  reactions: new Map(),
  votes: new Map(),
  pollEndedAt: null,
});
export const isGone = (message: Message) =>
  message.deleted || message.removed === true;
/** The card a message has: an event's, or its first link's when that was asked for. */
export function cardOf({ sent, plain }: Message): MessageView["card"] {
  if (sent.event) return { kind: "event", eventId: sent.event };
  return sent.card && !sent.poll && !plain
    ? madeUpCard(websitesIn(sent.text)[0])
    : null;
}
export const AS_IT_CAME: Arranged = {
  pinnedAt: null,
  mutedUntil: null,
  mentions: true,
  archivedN: null,
  clearedN: null,
  marked: false,
};

/** How many messages a search answers with at most. */
export const FOUND = 50;
/** The messages among these, the newest first. */
export const messagesFrom = (items: readonly ChatItem[]) =>
  items.filter((item) => item.kind === "message").reverse();
