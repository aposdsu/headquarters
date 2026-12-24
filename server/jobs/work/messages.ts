import {
  followNewDay,
  followSwitch,
  tellEveryone,
} from "../../messages/access.ts";
import { followChapterChats } from "../../messages/chapter-chats.ts";
import {
  accessJob,
  chatJob,
  memberJob,
  resendJob,
  settingsJob,
} from "../../messages/jobs.ts";
import {
  MESSAGES_RESET,
  orAtTheReset,
  resetJob,
} from "../../messages/pause.ts";
import {
  dropWaiting,
  followPayload,
  MESSAGES_ACCESS,
  MESSAGES_CHAT,
  MESSAGES_FOLLOW,
  MESSAGES_MEMBER,
  MESSAGES_RESEND,
  MESSAGES_SETTINGS,
} from "../../messages/queue.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon, queuedWorkIn } from "../outbox.ts";

export default {
  handlers: {
    // Tells the messages service who's in a chat and what's true of it.
    [MESSAGES_CHAT]: orAtTheReset(chatJob),
    // Who a member is, what they may do, and the devices push reaches.
    [MESSAGES_MEMBER]: orAtTheReset(memberJob),
    // The chats of members, whose state depends on who's in them.
    [MESSAGES_RESEND]: orAtTheReset(resendJob),
    // Closes the connections of members whose access ended.
    [MESSAGES_ACCESS]: orAtTheReset(accessJob),
    // The app's own name and address.
    [MESSAGES_SETTINGS]: orAtTheReset(settingsJob),
    // The delivery booked for when the service's daily limit starts again.
    [MESSAGES_RESET]: resetJob,
    // A switch changed from the command line.
    [MESSAGES_FOLLOW]: ({ payload, db }) =>
      followSwitch(db, followPayload.parse(payload)),
  },
  daily: [
    {
      order: 170,
      task: async ({ db, qstash }) => {
        const queued = await db.transaction(async (tx) => {
          await dropWaiting(tx);
          await followNewDay(tx);
          // A term can begin or end by its dates alone.
          await followChapterChats(tx);
          await tellEveryone(tx);
          return queuedWorkIn(tx);
        });
        if (queued) await deliverSoon(qstash);
      },
    },
  ],
} satisfies Work;
