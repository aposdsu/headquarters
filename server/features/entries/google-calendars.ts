import type { FeatureEntry } from "../list.ts";

export default {
  order: 310,
  area: "events",
  name: "google-calendars",
  label: "Google calendars",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "A public Google calendar for each requirement and chapter calendar, kept in step with the app's events",
  // It changes Google and has no pages. It's chapter-wide: only "Everyone"
  // turns it on.
  paths: [],
} as const satisfies FeatureEntry;
