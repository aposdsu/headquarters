import { MESSAGES_ACCOUNT_DELETED } from "../../messages/queue.ts";
import { eraseJob } from "../../messages/retention.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Erases what someone whose account was deleted wrote, from every chat.
    [MESSAGES_ACCOUNT_DELETED]: eraseJob,
  },
} satisfies Work;
