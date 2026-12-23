import { z } from "zod";
import { asked, askedInChat, part } from "../part.ts";
import { id, LIMITS, messageId } from "../shapes.ts";

const option = z
  .int()
  .nonnegative()
  .max(LIMITS.pollOptions - 1);

/** Voting in a poll. A new one goes in a message. */
export default part({
  commands: [
    /** Every option they now choose, by position, so a repeat does no harm. */
    z.object({
      type: z.literal("vote"),
      ...askedInChat,
      messageId,
      options: z.array(option).max(LIMITS.pollOptions),
    }),
    /** "End poll", or its Undo. */
    z.object({
      type: z.literal("end-poll"),
      ...askedInChat,
      messageId,
      ended: z.boolean(),
    }),
    z.object({ type: z.literal("voters"), ...askedInChat, messageId }),
  ],
  events: [
    /** Who chose each option, in the options' order. */
    z.object({
      type: z.literal("voters"),
      ...asked,
      messageId,
      options: z.array(z.array(id)).max(LIMITS.pollOptions),
    }),
  ],
  calls: [],
});
