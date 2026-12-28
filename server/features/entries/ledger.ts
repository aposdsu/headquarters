import type { FeatureEntry } from "../list.ts";

export default {
  order: 330,
  area: "money",
  name: "ledger",
  label: "Ledger",
  // Placeholder copy, not yet worded by the designer.
  covers: "The Money page's ledger: money in and out, and its CSV",
  // The Ledger tab is on the Money page, which the dues switch covers.
  paths: ["/money/budgets"],
} as const satisfies FeatureEntry;
