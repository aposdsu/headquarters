import type { MenuEntry } from "../menu.ts";

export default [
  // While the Members tab is off, Membership is its Invitations tab.
  {
    group: "Officer",
    order: 100,
    label: "Membership",
    href: "/members/invitations",
    icon: "user-plus",
    feature: "invitations",
    unless: "roster",
    anyOf: ["invite-and-import-members"],
  },
] satisfies MenuEntry[];
