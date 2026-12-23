import {
  followNewDay,
  followSwitch,
  tellEveryone,
} from "../../messages/access.ts";
import {
  deleteUnreadableChats,
  followChapterChats,
} from "../../messages/chapter-chats.ts";
import {
  accessJob,
  chatJob,
  deletedChatJob,
  memberJob,
  resendJob,
  settingsJob,
} from "../../messages/jobs.ts";
import {
  MESSAGES_ACCESS,
  MESSAGES_CHAT,
  MESSAGES_CHAT_DELETED,
  MESSAGES_FOLLOW,
  MESSAGES_MEMBER,
  MESSAGES_RESEND,
  MESSAGES_SETTINGS,
  queueSettings,
} from "../../messages/queue.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon, queuedWorkIn } from "../outbox.ts";

export default {
  handlers: {
    // Tells the messages service who's in a chat and what's true of it.
    [MESSAGES_CHAT]: chatJob,
    // Erases a chat that HQ deleted.
    [MESSAGES_CHAT_DELETED]: deletedChatJob,
    // Who a member is, what they may do, and the devices push reaches.
    [MESSAGES_MEMBER]: memberJob,
    // The chats of members, whose state depends on who's in them.
    [MESSAGES_RESEND]: resendJob,
    // Closes the connections of members whose access ended.
    [MESSAGES_ACCESS]: accessJob,
    // The app's own name and address.
    [MESSAGES_SETTINGS]: settingsJob,
    // A switch changed from the command line.
    [MESSAGES_FOLLOW]: ({ db }) => followSwitch(db),
  },
  daily: [
    {
      order: 170,
      task: async ({ db, qstash }) => {
        const queued = await db.transaction(async (tx) => {
          await followNewDay(tx);
          // A term can begin or end by its dates alone.
          await followChapterChats(tx);
          await deleteUnreadableChats(tx);
          await tellEveryone(tx);
          // The app's address is set where it's hosted, so nothing in HQ says
          // when it changed.
          await queueSettings(tx);
          return queuedWorkIn(tx);
        });
        if (queued) await deliverSoon(qstash);
      },
    },
  ],
} satisfies Work;
