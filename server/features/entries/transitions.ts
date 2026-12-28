import type { FeatureEntry } from "../list.ts";

export default {
  order: 140,
  area: "members",
  name: "transitions",
  label: "Transitions",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Hand-overs between terms: the hand-over task, and next term's holders getting a position's permissions once it's done",
  // No pages of its own: the hand-over is a task, and its box is on a
  // position's page.
  paths: [],
} as const satisfies FeatureEntry;
