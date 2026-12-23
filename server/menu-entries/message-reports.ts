import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Officer",
    order: 200,
    label: "Message reports",
    href: "/message-reports",
    icon: "flag",
    boardOnly: true,
    feature: "messages",
  },
] satisfies MenuEntry[];
