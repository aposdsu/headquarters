import type { FeatureEntry } from "../list.ts";

export default {
  order: 250,
  area: "events",
  name: "minutes",
  label: "Meeting minutes",
  covers: "The Minutes box on an event's page, and linking a Google Doc to it",
  // No pages of its own: a box and a button on the event page, which leaves
  // them out.
  paths: [],
} as const satisfies FeatureEntry;
