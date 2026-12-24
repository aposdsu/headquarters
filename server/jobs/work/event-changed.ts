import { sayEventsChanged } from "../../messages/event-chats.ts";
import {
  EVENT_CHANGED_KIND,
  readEventChanged,
  sendEventChangedNotices,
} from "../../notifications/event-changed.ts";
import type { Work } from "../handlers.ts";

const tellEveryone = sendEventChangedNotices();

export default {
  handlers: {
    // An event's time or place changed: everyone signed up is told.
    // Its chat first, which a refused email doesn't keep waiting.
    [EVENT_CHANGED_KIND]: async (work) => {
      const { at, changes } = readEventChanged(work.payload);
      await sayEventsChanged(work.db, at, changes);
      await tellEveryone(work);
    },
  },
} satisfies Work;
