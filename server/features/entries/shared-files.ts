import type { FeatureEntry } from "../list.ts";

export default {
  order: 130,
  name: "shared-files",
  label: "Shared files",
  covers:
    "The Shared files and Manage shared files pages, their folders, and adding a file by link",
  // Folders open at /files/<folder> and /files/manage/<folder>.
  paths: ["/files"],
} as const satisfies FeatureEntry;
