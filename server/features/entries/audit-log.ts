import type { FeatureEntry } from "../list.ts";

export default {
  order: 470,
  area: "running",
  name: "audit-log",
  label: "Audit log",
  covers: "The Audit log page: every change, who made it and when",
  paths: ["/admin/audit"],
} as const satisfies FeatureEntry;
