import type { FeatureEntry } from "../list.ts";

export default {
  order: 320,
  area: "money",
  name: "dues",
  label: "Dues",
  // Placeholder copy, not yet worded by the designer.
  covers: "What I owe, and the Money page's dues, fees and recorded payments",
  paths: ["/owe", "/money"],
} as const satisfies FeatureEntry;
