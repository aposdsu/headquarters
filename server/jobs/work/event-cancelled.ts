import {
  EVENT_CANCELLED_KIND,
  sendEventCancelledEmails,
} from "../../email/event-cancelled.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // An event was cancelled: one email to each member signed up.
    [EVENT_CANCELLED_KIND]: sendEventCancelledEmails(),
  },
} satisfies Work;
