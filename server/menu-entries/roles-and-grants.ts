import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Admin",
    order: 10,
    label: "Permissions",
    href: "/permissions",
    icon: "key-round",
    anyOf: ["change-permissions"],
    feature: "roles-and-grants",
  },
  {
    group: "Officer",
    order: 120,
    label: "Role assignments",
    href: "/roles",
    icon: "badge-check",
    anyOf: ["assign-roles"],
    feature: "roles-and-grants",
  },
] satisfies MenuEntry[];
