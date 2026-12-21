import type { FeatureEntry } from "../list.ts";

export default {
  order: 310,
  name: "subscribed-calendars",
  label: "Subscribed calendars",
  covers: "Adding calendars other chapters share, and their events on Events",
  paths: [
    "/settings/chapter/calendars/subscribe",
    "/settings/chapter/calendars/subscribed",
  ],
} as const satisfies FeatureEntry;
