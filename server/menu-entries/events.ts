import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Top",
    order: 20,
    label: "Events",
    href: "/events",
    icon: "calendar-days",
  },
  {
    group: "Officer",
    order: 10,
    label: "Closing queue",
    href: "/closing-queue",
    icon: "inbox",
    anyOf: ["close-events", "edit-all-calendars"],
    orEditor: true,
    feature: "events",
  },
] satisfies MenuEntry[];
