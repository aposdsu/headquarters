import { z } from "zod";
import { asked, askedInChat, part } from "../part.ts";
import { at, fileView, id, linkCard, messageId } from "../shapes.ts";

const from = { messageId, from: id, at };

/** A chat's photos, links and files, newest first. */
export default part({
  commands: [
    z.object({
      type: z.literal("media"),
      ...askedInChat,
      kind: z.enum(["photos", "links", "files"]),
      /** The last message already shown, for what came before it. */
      before: messageId.nullable(),
    }),
  ],
  events: [
    z.object({
      type: z.literal("media"),
      ...asked,
      chatId: id,
      items: z.array(
        z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("file"), ...from, file: fileView }),
          z.object({ kind: z.literal("link"), ...from, card: linkCard }),
        ]),
      ),
      more: z.boolean(),
    }),
  ],
  calls: [],
});
