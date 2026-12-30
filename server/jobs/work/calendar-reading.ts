import {
  GOOGLE_CALENDAR_EMAIL_KIND,
  sendGoogleCalendarEmail,
} from "../../email/google-calendar.ts";
import { refreshAllBusyTimes } from "../../google/busy-times.ts";
import { revokeGoogleCalendar } from "../../google/revoke.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A member disconnected Google Calendar.
    "google-calendar-revoke": revokeGoogleCalendar(),
    // Telling a member a Google Calendar was connected to their account.
    [GOOGLE_CALENDAR_EMAIL_KIND]: sendGoogleCalendarEmail(),
  },
  daily: [
    // Members' busy times for the free-time heat map, read again.
    { order: 60, task: async ({ db }) => void (await refreshAllBusyTimes(db)) },
  ],
} satisfies Work;
