import type { FeatureEntry } from "../list.ts";

export default {
  order: 70,
  area: "members",
  name: "member-timeline",
  label: "Member timeline",
  covers: "The timeline on a member's profile, and officers' private notes",
  // A box on the profile, with no pages of its own.
  paths: [],
} as const satisfies FeatureEntry;
