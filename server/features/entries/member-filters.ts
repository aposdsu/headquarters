import type { FeatureEntry } from "../list.ts";

export default {
  order: 60,
  area: "members",
  name: "member-filters",
  label: "Member filters",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Saving filters on the officer table to use again, and filtering the Members page",
  // Parts of the Members page and the officer table, which each leave them
  // out.
  paths: [],
} as const satisfies FeatureEntry;
