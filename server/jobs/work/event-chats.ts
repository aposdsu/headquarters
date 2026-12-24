import { archiveJob, queueArchiving } from "../../messages/event-chats.ts";
import { orAtTheReset } from "../../messages/pause.ts";
import { MESSAGES_ARCHIVE } from "../../messages/queue.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon, queuedWorkIn } from "../outbox.ts";

export default {
  handlers: {
    // Moves the chats of events a week ago to Archived.
    [MESSAGES_ARCHIVE]: orAtTheReset(archiveJob),
  },
  daily: [
    {
      // After what messages.ts drops while Messages is off.
      order: 172,
      task: async ({ db, qstash }) => {
        const queued = await db.transaction(async (tx) => {
          await queueArchiving(tx);
          return queuedWorkIn(tx);
        });
        if (queued) await deliverSoon(qstash);
      },
    },
  ],
} satisfies Work;
