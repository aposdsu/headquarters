import {
  readSubscribedCalendar,
  readSubscribedCalendarsDaily,
  SUBSCRIBED_READ_KIND,
} from "../../subscribed-calendars.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The events of a calendar HQ only reads.
    [SUBSCRIBED_READ_KIND]: readSubscribedCalendar(),
  },
  daily: [
    // Every subscribed calendar, read again.
    { order: 80, task: readSubscribedCalendarsDaily() },
  ],
} satisfies Work;
