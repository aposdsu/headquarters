import type { FeatureEntry } from "../list.ts";

export default {
  order: 280,
  area: "events",
  name: "calendar-adding",
  label: "Adding events to Google Calendar",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Adding the events members sign up for to their own Google Calendar, once Google approves the permission",
  // It works on top of "google-calendars" and has no pages of its own.
  // It's chapter-wide: only "Everyone" turns it on.
  paths: [],
  notReady:
    "Google hasn't approved the calendar permission yet. You can turn it on once it has.",
} as const satisfies FeatureEntry;
