import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Officer",
    order: 20,
    label: "Free time",
    href: "/free-time",
    icon: "calendar-clock",
    anyOf: ["edit-all-calendars"],
    orEditor: true,
    feature: "calendar-reading",
  },
] satisfies MenuEntry[];
