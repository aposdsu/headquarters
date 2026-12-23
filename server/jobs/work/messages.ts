import {
  followLater,
  followNewDay,
  tellEveryone,
} from "../../messages/access.ts";
import {
  accessJob,
  chatJob,
  memberJob,
  settingsJob,
} from "../../messages/jobs.ts";
import {
  MESSAGES_ACCESS,
  followPayload,
  MESSAGES_CHAT,
  MESSAGES_FOLLOW,
  MESSAGES_MEMBER,
  MESSAGES_SETTINGS,
  queueSettings,
} from "../../messages/queue.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon } from "../outbox.ts";

export default {
  handlers: {
    // Tells the messages service who's in a chat and what's true of it.
    [MESSAGES_CHAT]: chatJob,
    // Who a member is, what they may do, and the devices push reaches.
    [MESSAGES_MEMBER]: memberJob,
    // Closes the connections of members whose access ended.
    [MESSAGES_ACCESS]: accessJob,
    // The app's own name and address.
    [MESSAGES_SETTINGS]: settingsJob,
    // A switch changed from the command line.
    [MESSAGES_FOLLOW]: ({ payload, db }) =>
      followLater(db, followPayload.parse(payload)),
  },
  daily: [
    {
      order: 170,
      task: async ({ db, qstash }) => {
        await followNewDay(db);
        await tellEveryone(db);
        // The app's address is set where it's hosted, so nothing in HQ says
        // when it changed.
        await queueSettings(db);
        await deliverSoon(qstash);
      },
    },
  ],
} satisfies Work;
