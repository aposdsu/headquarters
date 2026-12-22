import type { MenuEntry } from "../menu.ts";

export default [
  {
    group: "Top",
    order: 30,
    label: "Requirements",
    href: "/tasks",
    icon: "list-checks",
  },
  {
    group: "Officer",
    order: 30,
    label: "Manage requirements",
    href: "/requirements",
    icon: "clipboard-list",
    anyOf: ["set-requirements", "add-credit-by-hand"],
    orWith: [
      { anyOf: ["create-tasks"], feature: "tasks" },
      { anyOf: ["approve-form-answers"], feature: "form-builder" },
    ],
    feature: "requirements",
  },
] satisfies MenuEntry[];
