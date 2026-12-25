import type { FeatureEntry } from "../list.ts";

export default {
  order: 410,
  area: "news",
  name: "shared-files",
  label: "Shared files",
  covers:
    "The Shared files and Manage shared files pages, and adding a file by link",
  // Folders open at /files/<folder> and /files/manage/<folder>.
  paths: ["/files"],
} as const satisfies FeatureEntry;
