import type { FeatureEntry } from "../list.ts";

export default {
  order: 170,
  area: "terms",
  name: "tasks",
  label: "Tasks",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Tasks officers set for members, ticked off on Requirements and followed on Manage requirements",
  // Requirements (/tasks) itself is always there; the task pages under it
  // are this feature's.
  paths: ["/tasks/*"],
} as const satisfies FeatureEntry;
