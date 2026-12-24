import { getChapterSettings } from "../../chapter-settings.ts";
import { chapterToday } from "../../chapter-time.ts";
import { orAtTheReset } from "../../messages/pause.ts";
import {
  MESSAGES_CHAT_DELETED,
  MESSAGES_CHECK,
  queueCheck,
} from "../../messages/queue.ts";
import { checkJob, eraseChatJob } from "../../messages/retention.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon, queuedWorkIn } from "../outbox.ts";

export default {
  handlers: {
    // Compares every chat with the messages service and puts right what differs.
    [MESSAGES_CHECK]: orAtTheReset(checkJob),
    // Erases a chat HQ deleted.
    [MESSAGES_CHAT_DELETED]: orAtTheReset(eraseChatJob),
  },
  daily: [
    {
      // After what messages.ts drops while Messages is off.
      order: 171,
      task: async ({ db, qstash }) => {
        const queued = await db.transaction(async (tx) => {
          const { timeZone } = await getChapterSettings(tx);
          await queueCheck(tx, chapterToday(timeZone));
          return queuedWorkIn(tx);
        });
        if (queued) await deliverSoon(qstash);
      },
    },
  ],
} satisfies Work;
