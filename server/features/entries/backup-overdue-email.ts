import type { FeatureEntry } from "../list.ts";

export default {
  order: 490,
  area: "running",
  name: "backup-overdue-email",
  label: "Backup overdue email",
  covers: "The email to the system admin and the advisor when a backup is late",
  // It sends email and has no pages.
  paths: [],
} as const satisfies FeatureEntry;
