import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Admin",
    order: 40,
    label: "Feature switches",
    href: "/system/feature-switches",
    icon: "toggle-right",
    switches: true,
  },
] satisfies MenuEntry[];
