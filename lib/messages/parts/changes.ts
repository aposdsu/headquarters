import { z } from "zod";
import { askedInChat, part } from "../part.ts";
import { askedMentions, LIMITS, messageId } from "../shapes.ts";

/** Changing a message's words, and deleting your own. */
export default part({
  commands: [
    z.object({
      type: z.literal("edit"),
      ...askedInChat,
      messageId,
      text: z.string().max(LIMITS.text),
      mentions: askedMentions.optional(),
    }),
    z.object({ type: z.literal("delete"), ...askedInChat, messageId }),
  ],
  events: [],
  calls: [],
});
