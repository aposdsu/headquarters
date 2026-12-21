import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Chapter",
    order: 40,
    label: "Announcements",
    href: "/announcements",
    icon: "megaphone",
    feature: "announcements",
  },
  {
    group: "Officer",
    order: 70,
    label: "Manage announcements",
    href: "/announcements/manage",
    icon: "square-pen",
    anyOf: ["post-announcements"],
    feature: "announcements",
  },
] satisfies MenuEntry[];
