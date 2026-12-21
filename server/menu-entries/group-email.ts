import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Officer",
    order: 60,
    label: "Group email",
    href: "/group-email",
    icon: "mail",
    anyOf: ["email-a-group"],
    feature: "group-email",
  },
] satisfies MenuEntry[];
