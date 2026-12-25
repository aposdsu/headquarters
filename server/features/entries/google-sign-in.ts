import type { FeatureEntry } from "../list.ts";

export default {
  order: 20,
  area: "sign-in",
  name: "google-sign-in",
  label: "Google sign-in",
  covers: "Signing in with Google, and connecting a Google account in Settings",
  // No pages of its own: the box lives on the account page and the button
  // on the sign-in page, which each decide for themselves.
  paths: [],
} as const satisfies FeatureEntry;
