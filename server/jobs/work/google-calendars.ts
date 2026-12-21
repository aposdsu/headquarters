import {
  checkGoogleCalendarsDaily,
  googleCalendarHandlers,
} from "../../google/calendar-sync.ts";
import type { Work } from "../handlers.ts";

export default {
  // The chapter's Google calendars and their events, kept in line with HQ.
  handlers: googleCalendarHandlers(),
  daily: [
    // Anything changed in the chapter's Google calendars, put back.
    { order: 70, task: checkGoogleCalendarsDaily() },
  ],
} satisfies Work;
