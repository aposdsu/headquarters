import { z } from "zod";
import { asked, askedInChat, part } from "../part.ts";
import { id, messageView } from "../shapes.ts";

/** Words in one chat: the newest 50 messages that have them. */
export default part({
  commands: [
    z.object({
      type: z.literal("search"),
      ...askedInChat,
      text: z
        .string()
        .max(100)
        .refine((text) => text.trim().length >= 2, {
          error: "a search has two letters or more",
        }),
    }),
  ],
  events: [
    z.object({
      type: z.literal("found"),
      ...asked,
      chatId: id,
      messages: z.array(messageView).max(50),
    }),
  ],
  calls: [],
});
