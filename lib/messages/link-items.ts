// The links of a message as Media lists them.

import { siteOf } from "../links/page.ts";
import { websitesIn } from "./addresses.ts";
import type { CommandOf, EventOf, MessageView } from "./contract.ts";

export type MediaItem = EventOf<"media">["items"][number];
export type LinkItem = Extract<MediaItem, { kind: "link" }>;

/** How many items are on a page, and at most of one message. */
export const MEDIA_PAGE = 30;
/** What a card has room for. */
const LONGEST = 4_000;

/** Every website a message leads to, each once, with its card if it has one. */
export function linksOf({
  id: messageId,
  from,
  at,
  text,
  card,
}: Pick<MessageView, "id" | "from" | "at" | "text" | "card">): LinkItem[] {
  return [...new Set(websitesIn(text))]
    .filter((address) => address.length <= LONGEST && URL.canParse(address))
    .slice(0, MEDIA_PAGE)
    .map((address) => ({
      kind: "link",
      messageId,
      from,
      at,
      card:
        card?.kind === "link" && card.address === address
          ? card
          : {
              kind: "link",
              address,
              site: siteOf(new URL(address)),
              title: "",
              video: false,
              picture: null,
            },
    }));
}

export type MediaKind = CommandOf<"media">["kind"];

/** What a message adds to one of Media's lists: nothing once it's out of sight. */
export const itemsOf = (kind: MediaKind, message: MessageView): MediaItem[] =>
  message.gone === null && !message.hidden && kind === "links"
    ? linksOf(message)
    : [];
