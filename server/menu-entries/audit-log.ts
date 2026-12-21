import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Admin",
    order: 20,
    label: "Audit log",
    href: "/admin/audit",
    icon: "scroll-text",
    anyOf: ["see-the-audit-log"],
    feature: "audit-log",
  },
] satisfies MenuEntry[];
