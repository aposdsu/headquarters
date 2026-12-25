import type { FeatureEntry } from "../list.ts";

export default {
  order: 10,
  area: "sign-in",
  name: "two-step-sign-in",
  label: "Two-step sign-in",
  covers: "The two-step sign-in rules, setting it up, and the code at sign-in",
  // The code step after signing in (signed out until it's done), setting it
  // up, and the Account page's setup and backup codes pages. The rules live
  // on the system admin's Settings, which says while the switch is off.
  paths: ["/two-step", "/settings/account/two-step"],
  signedOut: true,
} as const satisfies FeatureEntry;
