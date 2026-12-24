import { z } from "zod";
import { askedInChat, part } from "../part.ts";
import { id, messageId } from "../shapes.ts";

/** Seen, typing and who's online. None of it is stored but how far each has read. */
export default part({
  commands: [z.object({ type: z.literal("typing"), ...askedInChat })],
  events: [
    /**
     * How far people have read, for those who show it: who read further, or
     * everyone, in place of what was sent before, when `all` is set.
     */
    z.object({
      type: z.literal("seen"),
      chatId: id,
      all: z.boolean(),
      seen: z.array(z.object({ memberId: id, messageId })),
    }),
    z.object({ type: z.literal("typing"), chatId: id, memberId: id }),
    /** Who came online or went; everyone who's online, when `all` is set. */
    z.object({
      type: z.literal("online"),
      all: z.boolean(),
      people: z.array(z.object({ memberId: id, online: z.boolean() })),
    }),
  ],
  calls: [],
});
