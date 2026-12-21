import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Chapter",
    order: 10,
    label: "Members",
    href: "/members",
    icon: "users",
    feature: "roster",
  },
  {
    group: "Officer",
    order: 90,
    label: "Membership",
    href: "/members/manage",
    icon: "user-plus",
    feature: "roster",
    anyOf: [
      "invite-and-import-members",
      "manage-the-roster",
      "remove-members",
      "delete-an-account",
      "change-a-members-status",
    ],
  },
] satisfies MenuEntry[];
