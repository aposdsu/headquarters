import type { FeatureEntry } from "../list.ts";

export default {
  order: 480,
  area: "running",
  name: "bug-reports",
  label: "Bug reports",
  covers: "Report a bug in the menu, which posts a public GitHub issue",
  // No pages of its own: a dialog over whichever page the member is on.
  paths: [],
} as const satisfies FeatureEntry;
