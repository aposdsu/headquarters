import type { FeatureEntry } from "../list.ts";

export default {
  order: 370,
  name: "group-email",
  label: "Group email",
  // Placeholder copy, not yet worded by the designer.
  covers: "Writing one email to chosen members, and the emails sent",
  paths: ["/group-email"],
} as const satisfies FeatureEntry;
