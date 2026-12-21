import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Officer",
    order: 50,
    label: "Reports",
    href: "/reports",
    icon: "chart-column",
    anyOf: ["view-reports"],
    feature: "reports",
  },
] satisfies MenuEntry[];
