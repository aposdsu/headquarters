import type { FeatureEntry } from "../list.ts";

export default {
  order: 230,
  area: "events",
  name: "carpools",
  label: "Carpools",
  // Placeholder copy, not yet worded by the designer.
  covers: "Offering to drive to an event and taking a seat in a member's car",
  // The page under each event; the longer path wins over Events'.
  paths: ["/events/*/carpools"],
} as const satisfies FeatureEntry;
