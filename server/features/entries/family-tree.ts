import type { FeatureEntry } from "../list.ts";

export default {
  order: 80,
  area: "members",
  name: "family-tree",
  label: "Family tree",
  covers: "The family tree, families, and bigs and littles on profiles",
  // Under the roster's "/members"; the longer path wins.
  paths: ["/members/family-tree"],
} as const satisfies FeatureEntry;
