import type { FeatureEntry } from "../list.ts";

export default {
  order: 100,
  name: "graduation-order",
  label: "Graduation order",
  covers: "The graduation order, and graduating members from Membership",
  // Parts of other features' pages, which each leave them out.
  paths: [],
} as const satisfies FeatureEntry;
