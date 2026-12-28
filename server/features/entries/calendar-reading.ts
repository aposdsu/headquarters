import type { FeatureEntry } from "../list.ts";

export default {
  order: 270,
  area: "events",
  name: "calendar-reading",
  label: "Calendar reading",
  covers:
    "Connecting a Google Calendar, your own events on the calendar, and Free time",
  // The Events page is always there; only its Google parts are switched.
  paths: ["/settings/google-calendar", "/free-time"],
} as const satisfies FeatureEntry;
