import type { FeatureEntry } from "../list.ts";

export default {
  order: 160,
  name: "apoonline-import",
  label: "APOonline import",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Importing APOonline's member export: its columns recognised, its account types matched to HQ's, and members already imported found again",
  // No pages of its own: it works on the import page, which Invitations
  // switches.
  paths: [],
} as const satisfies FeatureEntry;
