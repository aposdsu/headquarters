import {
  checkGoogleCalendarsDaily,
  googleCalendarHandlers,
} from "../../google/calendar-sync.ts";
import { HELD_WORK_KIND } from "../../google/status.ts";
import type { Work } from "../handlers.ts";

export default {
  // The chapter's Google calendars and their events, kept in line with HQ.
  handlers: {
    ...googleCalendarHandlers(),
    [HELD_WORK_KIND]: async () => {},
  },
  daily: [
    // Anything changed in the chapter's Google calendars, put back.
    { order: 70, task: checkGoogleCalendarsDaily() },
  ],
} satisfies Work;
