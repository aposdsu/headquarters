import { z } from "zod";
import { asked, askedInChat, part } from "../part.ts";
import { linkCard, messageId } from "../shapes.ts";

/** A pasted link's card. */
export default part({
  commands: [
    /** Only the address: a title or picture from a browser is never believed. */
    z.object({
      type: z.literal("read-link"),
      ...asked,
      address: z.url({ protocol: /^https?$/ }).max(2_000),
    }),
    /** "Remove preview", or its Undo. */
    z.object({
      type: z.literal("remove-card"),
      ...askedInChat,
      messageId,
      removed: z.boolean(),
    }),
  ],
  events: [
    /** Null when the page gives nothing and it stays a plain link. */
    z.object({
      type: z.literal("link"),
      ...asked,
      card: linkCard.nullable(),
    }),
  ],
  calls: [],
});
