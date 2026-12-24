import type { Part } from "../part.ts";
import { MENTION, tellMentioned } from "../pushes.ts";

/** Naming people in a message, which tells them at once. */
export default {
  name: "mentions",
  steps: {
    // Only the messages with mentions, so finding someone's among their unread
    // ones doesn't read the rest, and a message without any writes no more.
    "mentions-index":
      "CREATE INDEX messages_mentioning ON messages (chat_id, n) WHERE mentions IS NOT NULL",
  },
  due: { [MENTION]: tellMentioned },
} satisfies Part;
