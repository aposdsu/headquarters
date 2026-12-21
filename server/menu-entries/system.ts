import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Admin",
    order: 30,
    label: "System",
    href: "/system",
    icon: "gauge",
    systemPage: true,
  },
] satisfies MenuEntry[];
