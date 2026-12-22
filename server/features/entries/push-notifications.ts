import type { FeatureEntry } from "../list.ts";

export default {
  order: 145,
  name: "push-notifications",
  label: "Push notifications",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Turning on push for a phone or computer, and the notifications HQ pushes to it",
  // No pages of its own: parts of Settings, which leaves them out.
  paths: [],
} as const satisfies FeatureEntry;
