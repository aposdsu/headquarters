import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Admin",
    order: 10,
    label: "Permissions",
    href: "/permissions",
    icon: "key-round",
    anyOf: ["change-permissions", "assign-roles"],
    feature: "roles-and-grants",
  },
] satisfies MenuEntry[];
