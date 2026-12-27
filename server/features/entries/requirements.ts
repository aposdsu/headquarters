import type { FeatureEntry } from "../list.ts";

export default {
  order: 160,
  area: "terms",
  name: "requirements",
  label: "Requirements",
  covers: "Manage requirements: what members owe each term",
  paths: ["/requirements"],
} as const satisfies FeatureEntry;
