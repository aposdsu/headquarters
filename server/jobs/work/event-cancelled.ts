import {
  EVENT_CANCELLED_KIND,
  readEventCancelled,
  sendEventCancelledEmails,
} from "../../email/event-cancelled.ts";
import { sayEventsCancelled } from "../../messages/event-chats.ts";
import type { Work } from "../handlers.ts";

const tellEveryone = sendEventCancelledEmails();

export default {
  handlers: {
    // An event was cancelled: one email to each member signed up.
    // Its chat first, which a refused email doesn't keep waiting.
    [EVENT_CANCELLED_KIND]: async (work) => {
      await sayEventsCancelled(
        work.db,
        readEventCancelled(work.payload).eventIds,
      );
      await tellEveryone(work);
    },
  },
} satisfies Work;
