import { z } from "zod";
import { asked, askedInChat, part } from "../part.ts";
import { at, id, LIMITS, mutedUntil } from "../shapes.ts";

/** What a member does to a chat on their own list. Nobody else sees any of it. */
export default part({
  commands: [
    z.object({
      type: z.literal("pin-chat"),
      ...askedInChat,
      pinned: z.boolean(),
    }),
    z.object({
      type: z.literal("mute"),
      ...askedInChat,
      /** Null turns the mute off. */
      until: mutedUntil,
      /** Whether a mention still notifies them. */
      mentions: z.boolean(),
    }),
    z.object({
      type: z.literal("archive"),
      ...askedInChat,
      archived: z.boolean(),
    }),
    /** Deletes it for this member only. */
    z.object({ type: z.literal("delete-chat"), ...askedInChat }),
    /** Marks chats read or unread. More than fit go in several of these. */
    z.object({
      type: z.literal("mark"),
      ...asked,
      chatIds: z.array(id).min(1).max(LIMITS.chatsMarked),
      unread: z.boolean(),
      /** What came after this moment isn't marked read. */
      upTo: at,
    }),
  ],
  events: [],
  calls: [],
});
