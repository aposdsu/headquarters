import type { FeatureEntry } from "../list.ts";

export default {
  order: 200,
  name: "requirements",
  label: "Requirements",
  covers: "Manage requirements: what members owe each term",
  paths: ["/requirements"],
} as const satisfies FeatureEntry;
