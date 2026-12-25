import type { FeatureEntry } from "../list.ts";

export default {
  order: 40,
  area: "sign-in",
  name: "invitations",
  label: "Invitations",
  covers:
    "Inviting by email, importing a spreadsheet, and accepting an invitation",
  // The first three sit under the roster's "/members"; the longer path wins.
  // The other two are the invited person's: the link's page, which they
  // open signed out, and onboarding.
  paths: [
    "/members/invitations",
    "/members/import",
    "/members/update",
    "/invite",
    "/welcome",
  ],
  signedOut: true,
} as const satisfies FeatureEntry;
