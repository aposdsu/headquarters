import type { FeatureEntry } from "../list.ts";

export default {
  order: 380,
  area: "news",
  name: "push-notifications",
  label: "Push notifications",
  covers: "Notifications on a phone or computer, even while the app is closed",
  // No pages of its own: parts of Settings, which leaves them out.
  paths: [],
} as const satisfies FeatureEntry;
