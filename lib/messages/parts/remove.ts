import { z } from "zod";
import { askedInChat, nothing, part } from "../part.ts";
import { at, id, messageId } from "../shapes.ts";

/** Removing someone else's message in a chapter chat. */
export default part({
  commands: [
    z.object({ type: z.literal("remove"), ...askedInChat, messageId }),
  ],
  events: [],
  calls: [
    {
      /** Asks HQ to write the audit entry; `key` names the removal, so once is enough. */
      name: "removed",
      to: "hq",
      key: "call",
      method: "POST",
      path: "/api/messages/removed",
      body: z.object({ key: id, chatId: id, byMemberId: id, at }),
      answer: nothing,
    },
  ],
});
