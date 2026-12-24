import type { Part } from "../part.ts";
import { quotesFor } from "../view.ts";

/**
 * What each reply is to, as the person looking may see it. Only the id of the
 * message is kept.
 */
export default {
  name: "replies",
  fill(chapter, place, messages) {
    const ids = messages.flatMap(({ replyTo }) => replyTo?.messageId ?? []);
    const quotes = quotesFor(chapter, place, ids);
    for (const one of messages)
      if (one.replyTo) one.replyTo = quotes.get(one.replyTo.messageId)!;
  },
} satisfies Part;
