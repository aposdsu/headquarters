import {
  EVENT_CHANGED_KIND,
  sendEventChangedNotices,
} from "../../notifications/event-changed.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // An event's time or place changed: everyone signed up is told.
    [EVENT_CHANGED_KIND]: sendEventChangedNotices(),
  },
} satisfies Work;
