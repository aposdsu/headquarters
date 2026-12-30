import type { FeatureEntry } from "../list.ts";

export default {
  order: 450,
  area: "reports",
  name: "leaderboards",
  label: "Leaderboards",
  covers: "The Leaderboards page: each requirement's members ranked by credit",
  paths: ["/leaderboards"],
} as const satisfies FeatureEntry;
