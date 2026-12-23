import { z } from "zod";
import { askedInChat, part } from "../part.ts";
import { LIMITS, mentions, messageId } from "../shapes.ts";

/** Changing a message's words, and deleting your own. */
export default part({
  commands: [
    z.object({
      type: z.literal("edit"),
      ...askedInChat,
      messageId,
      text: z.string().max(LIMITS.text),
      mentions: mentions.optional(),
    }),
    z.object({ type: z.literal("delete"), ...askedInChat, messageId }),
  ],
  events: [],
  calls: [],
});
