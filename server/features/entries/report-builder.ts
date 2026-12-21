import type { FeatureEntry } from "../list.ts";

export default {
  order: 360,
  name: "report-builder",
  label: "Report builder",
  // Placeholder copy, not yet worded by the designer.
  covers: "Building, saving, sharing and downloading your own reports",
  paths: ["/reports/custom", "/reports/new", "/reports/*"],
} as const satisfies FeatureEntry;
