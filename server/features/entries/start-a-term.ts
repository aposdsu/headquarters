import type { FeatureEntry } from "../list.ts";

export default {
  order: 150,
  area: "terms",
  name: "start-a-term",
  label: "Start a new term",
  covers:
    "Reviewing what carries over to a new term, starting it by itself, and the reminders",
  // Its page is part of Settings › Terms, which leaves it out.
  paths: [],
} as const satisfies FeatureEntry;
