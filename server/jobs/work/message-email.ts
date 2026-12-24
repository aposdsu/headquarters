import {
  createEmailJob,
  EMAIL_KIND,
  queueUnreadEmails,
} from "../../email/message-unread.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The morning email that says who wrote to them.
    [EMAIL_KIND]: createEmailJob(),
  },
  // After messages.ts has sent the service everyone's state.
  daily: [{ order: 172, task: queueUnreadEmails }],
} satisfies Work;
