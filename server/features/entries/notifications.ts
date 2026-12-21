import type { FeatureEntry } from "../list.ts";

export default {
  order: 140,
  name: "notifications",
  label: "Notifications",
  covers: "The bell, the Notifications page, and the notifications HQ sends",
  paths: ["/notifications", "/settings/notifications"],
} as const satisfies FeatureEntry;
