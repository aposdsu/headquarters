import type { FeatureEntry } from "../list.ts";

export default {
  order: 330,
  name: "calendar-adding",
  label: "Adding events to Google Calendar",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Adding the events members sign up for to their own Google Calendar, once Google approves the permission",
  // It works on top of "google-calendars" and has no pages of its own.
  // It's chapter-wide: only "Everyone" turns it on.
  paths: [],
} as const satisfies FeatureEntry;
