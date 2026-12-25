import type { FeatureEntry } from "../list.ts";

export default {
  order: 460,
  area: "running",
  name: "chapter-setup",
  label: "Chapter setup",
  covers:
    "The setup checklist, and the chapter's name, time zone, logo, color and menu",
  // Settings itself isn't behind it: the Chapter groups only show while
  // it's on (app/(app)/(shell)/settings/groups.ts).
  paths: ["/setup", "/settings/chapter"],
} as const satisfies FeatureEntry;
