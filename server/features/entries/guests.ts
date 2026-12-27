import type { FeatureEntry } from "../list.ts";

export default {
  order: 220,
  area: "events",
  name: "guests",
  label: "Guests",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Adding guests to an event by email or by name, and changing their answers",
  // No pages of its own: a dialog from More actions and a menu on each
  // guest of the sign-up list.
  paths: [],
} as const satisfies FeatureEntry;
