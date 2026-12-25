import type { FeatureEntry } from "../list.ts";

export default {
  order: 50,
  area: "members",
  name: "roster",
  label: "Members",
  covers: "The Members page, profiles, and the chapter's profile fields",
  // Your own profile is /profile (the account menu's "Your profile").
  paths: ["/members", "/profile", "/settings/chapter/profile-fields"],
} as const satisfies FeatureEntry;
