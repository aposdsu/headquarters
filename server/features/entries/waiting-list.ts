import type { FeatureEntry } from "../list.ts";

export default {
  order: 210,
  area: "events",
  name: "waiting-list",
  label: "Waiting lists",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Joining the waiting list of a full event, spots held for members who ask first, and adding or taking people off an event's list",
  // No pages of its own: parts of the event page and a row on Chapter
  // settings › Events, which each leave them out.
  paths: [],
} as const satisfies FeatureEntry;
