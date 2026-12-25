import type { FeatureEntry } from "../list.ts";

export default {
  order: 200,
  area: "events",
  name: "check-in",
  label: "Check-in",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Checking in to events with the organiser's changing QR code, checking people in by hand, and the chapter's check-in settings",
  // The organiser's screen under each event (the longer path wins over
  // Events'), the page a scan opens, and its Settings group. A member who
  // scans while signed out is sent to sign in, so the switch is read for
  // them too.
  paths: ["/events/*/check-in", "/check-in", "/settings/chapter/check-in"],
  signedOut: true,
} as const satisfies FeatureEntry;
