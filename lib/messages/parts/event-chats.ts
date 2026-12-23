import { z } from "zod";
import { nothing, part } from "../part.ts";
import { id, LIMITS } from "../shapes.ts";

/** Moves event chats to Archived a week after their last date. */
export default part({
  commands: [],
  events: [],
  calls: [
    {
      /** For everyone in them who hasn't pinned them. */
      name: "archive-chats",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/chats/archive",
      body: z.object({ chatIds: z.array(id).min(1).max(LIMITS.people) }),
      answer: nothing,
    },
  ],
});
