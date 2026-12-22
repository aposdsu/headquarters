import type { FeatureEntry } from "../list.ts";

export default {
  order: 135,
  name: "minutes",
  // Placeholder copy, not yet worded by the designer.
  label: "Meeting minutes",
  covers: "Linking a Google Doc as an event's minutes, on the event's page",
  // No pages of its own: a box and a button on the event page, which leaves
  // them out.
  paths: [],
} as const satisfies FeatureEntry;
