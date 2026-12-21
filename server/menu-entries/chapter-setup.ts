import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Admin",
    order: 50,
    label: "Setup checklist",
    href: "/setup",
    icon: "list-checks",
    adminOnly: true,
    feature: "chapter-setup",
  },
] satisfies MenuEntry[];
