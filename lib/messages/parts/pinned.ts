import { z } from "zod";
import { askedInChat, part } from "../part.ts";
import { messageId } from "../shapes.ts";

/** The one message pinned in a chat, for everyone in it. */
export default part({
  commands: [
    /** Another takes the last one's place; null unpins. */
    z.object({
      type: z.literal("pin"),
      ...askedInChat,
      messageId: messageId.nullable(),
    }),
  ],
  events: [],
  calls: [],
});
