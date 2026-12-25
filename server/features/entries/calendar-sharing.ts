import type { FeatureEntry } from "../list.ts";

export default {
  order: 290,
  area: "events",
  name: "calendar-sharing",
  label: "Calendar sharing",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Sharing calendars by email, subscribing to them, and an event's Share button",
  // No pages of its own: dialogs on the Events page, a calendar's settings
  // and an event's page.
  paths: [],
} as const satisfies FeatureEntry;
