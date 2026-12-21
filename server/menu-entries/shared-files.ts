import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Chapter",
    order: 30,
    label: "Shared files",
    href: "/files",
    icon: "folder",
    feature: "shared-files",
  },
  {
    group: "Officer",
    order: 80,
    label: "Manage shared files",
    href: "/files/manage",
    icon: "folder-cog",
    anyOf: ["manage-shared-files"],
    feature: "shared-files",
  },
] satisfies MenuEntry[];
