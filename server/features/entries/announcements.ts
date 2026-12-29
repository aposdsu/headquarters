import type { FeatureEntry } from "../list.ts";

export default {
  order: 350,
  area: "news",
  name: "announcements",
  label: "Announcements",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Announcements, Manage announcements, and announcements on home and in Search",
  paths: ["/announcements"],
} as const satisfies FeatureEntry;
