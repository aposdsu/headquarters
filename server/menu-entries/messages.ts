import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Top",
    order: 50,
    label: "Messages",
    href: "/messages",
    icon: "message-square",
    feature: "messages",
  },
] satisfies MenuEntry[];
