import type { FeatureEntry } from "../list.ts";

export default {
  order: 430,
  area: "reports",
  name: "reports",
  label: "Reports",
  // Placeholder copy, not yet worded by the designer.
  covers: "Reports, starting with the Member details report and its CSV",
  // Named one by one: the report builder's saved reports are every other
  // address under "/reports", and the longer path wins.
  paths: [
    "/reports",
    "/reports/progress",
    "/reports/profiles",
    "/reports/attendance",
    "/reports/member-details",
  ],
} as const satisfies FeatureEntry;
