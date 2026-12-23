import type { FeatureEntry } from "../list.ts";

export default {
  order: 105,
  name: "start-a-term",
  label: "Start a new term",
  covers:
    // Placeholder copy from "for", not yet worded by the designer.
    "Reviewing what carries over to a new term, starting it by itself, and the reminders, for terms added once it's on for everyone",
  // Its page is part of Settings › Terms, which leaves it out.
  paths: [],
} as const satisfies FeatureEntry;
