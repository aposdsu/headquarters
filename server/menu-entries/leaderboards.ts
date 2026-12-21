import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Chapter",
    order: 20,
    label: "Leaderboards",
    href: "/leaderboards",
    icon: "list-ordered",
    feature: "leaderboards",
  },
] satisfies MenuEntry[];
