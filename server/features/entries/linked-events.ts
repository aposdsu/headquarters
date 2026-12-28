import type { FeatureEntry } from "../list.ts";

export default {
  order: 240,
  area: "events",
  name: "linked-events",
  label: "Linked events",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Linking events into a set whose credit comes once a member has attended every part",
  // No pages of its own: a section of the event form and a row on the
  // event page, which each leave it out.
  paths: [],
} as const satisfies FeatureEntry;
