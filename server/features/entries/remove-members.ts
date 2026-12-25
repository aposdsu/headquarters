import type { FeatureEntry } from "../list.ts";

export default {
  order: 100,
  area: "members",
  name: "remove-members",
  label: "Removing members",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Removing a member from the chapter after seeing what changes, the Removed tab, and restoring a removed member",
  // The menu items live on a member's profile; the Removed tab is its own
  // page under Membership (the longer path wins over the roster's).
  paths: ["/members/removed"],
} as const satisfies FeatureEntry;
