import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Top",
    order: 40,
    label: "What I owe",
    href: "/owe",
    icon: "wallet",
    feature: "dues",
  },
  {
    group: "Officer",
    order: 40,
    label: "Money",
    href: "/money",
    icon: "banknote",
    anyOf: ["manage-dues-and-fees"],
    orWith: { anyOf: ["manage-the-ledger"], feature: "ledger" },
    orBudgets: true,
    feature: "dues",
  },
] satisfies MenuEntry[];
