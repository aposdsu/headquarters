import type { FeatureEntry } from "../list.ts";

export default {
  order: 340,
  area: "money",
  name: "store",
  label: "Store",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "The chapter store: items, ordering, cancelling, and marking orders paid and picked up",
  // The store, each item and order. Settings › Money, with the Venmo
  // account, shows while dues or the store is on, so neither owns it.
  paths: ["/store"],
} as const satisfies FeatureEntry;
