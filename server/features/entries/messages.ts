import type { FeatureEntry } from "../list.ts";

export default {
  order: 390,
  area: "news",
  name: "messages",
  label: "Private messages",
  covers: "Messages between members, and Message reports",
  paths: [
    "/messages",
    "/message-reports",
    "/system/settings/messages",
    "/system/settings/alerts/messages",
  ],
} as const satisfies FeatureEntry;
