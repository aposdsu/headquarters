import { getChapterSettings } from "../../chapter-settings.ts";
import { chapterToday } from "../../chapter-time.ts";
import { MESSAGES_CHECK, queueCheck } from "../../messages/queue.ts";
import { checkJob } from "../../messages/retention.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon, queuedWorkIn } from "../outbox.ts";

export default {
  handlers: {
    // Compares every chat with the messages service and puts right what differs.
    [MESSAGES_CHECK]: checkJob,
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
