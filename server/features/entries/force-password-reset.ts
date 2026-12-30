import type { FeatureEntry } from "../list.ts";

export default {
  order: 30,
  area: "sign-in",
  name: "force-password-reset",
  label: "Force password reset",
  covers: "Making a member choose a new password at their next sign-in",
  // The page a member sees signing in with the old password; the menu entry
  // and action are on a member's profile.
  paths: ["/reset-required"],
  signedOut: true,
} as const satisfies FeatureEntry;
