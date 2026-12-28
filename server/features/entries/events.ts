import type { FeatureEntry } from "../list.ts";

export default {
  order: 190,
  area: "events",
  name: "events",
  label: "Events",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Creating and editing chapter events, each event's page, and volunteering to chair",
  // The Events page itself is always there; the pages under it, the
  // chapter's Events settings and the closing queue are this feature's.
  paths: ["/events/*", "/settings/chapter/events", "/closing-queue"],
} as const satisfies FeatureEntry;
