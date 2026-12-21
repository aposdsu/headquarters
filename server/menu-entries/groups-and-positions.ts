import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Officer",
    order: 110,
    label: "Groups and positions",
    href: "/groups",
    icon: "network",
    anyOf: ["manage-groups-and-positions"],
    feature: "groups-and-positions",
  },
] satisfies MenuEntry[];
