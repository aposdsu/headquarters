import type { FeatureEntry } from "../list.ts";

export default {
  order: 440,
  name: "messages",
  label: "Private messages",
  covers: "Messages between members, and Message reports",
  paths: ["/messages", "/message-reports"],
} as const satisfies FeatureEntry;
