import type { FeatureEntry } from "../list.ts";

export default {
  order: 420,
  area: "news",
  name: "home-page",
  label: "Home page",
  // Placeholder copy, not yet worded by the designer.
  covers: "Customize home: members move and hide the blocks on their home page",
  // A dialog over home, which stays up (in the starting order) while it's off.
  paths: [],
} as const satisfies FeatureEntry;
