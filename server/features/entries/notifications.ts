import type { FeatureEntry } from "../list.ts";

export default {
  order: 370,
  area: "news",
  name: "notifications",
  label: "Notifications",
  covers:
    "The bell, the Notifications page, and the notifications the app sends",
  paths: ["/notifications", "/settings/notifications"],
} as const satisfies FeatureEntry;
