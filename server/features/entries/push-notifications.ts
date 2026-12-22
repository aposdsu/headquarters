import type { FeatureEntry } from "../list.ts";

export default {
  order: 145,
  name: "push-notifications",
  label: "Push notifications",
  covers: "Notifications on a phone or computer, even while HQ is closed",
  // No pages of its own: parts of Settings, which leaves them out.
  paths: [],
} as const satisfies FeatureEntry;
