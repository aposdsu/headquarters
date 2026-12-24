import { z } from "zod";
import { askedInChat, part } from "../part.ts";
import { messageId } from "../shapes.ts";

/** The one message pinned in a chat, for everyone in it. */
export default part({
  commands: [
    /**
     * Another takes the last one's place; null unpins. `undo` takes back pinning
     * this one, if it's still pinned: what it took the place of is pinned again,
     * if that's still there. `again` takes back unpinning this one, unless
     * another has been pinned since. The answer doesn't say whether anything was.
     */
    z.object({
      type: z.literal("pin"),
      ...askedInChat,
      messageId: messageId.nullable(),
      undo: z.boolean().optional(),
      again: z.boolean().optional(),
    }),
  ],
  events: [],
  calls: [],
});
