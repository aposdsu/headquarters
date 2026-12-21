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
    // "approve-form-answers" joins for the Tasks tab when form tasks are
    // built, so nobody is shown a page they can't use until then.
    anyOf: ["set-requirements", "add-credit-by-hand"],
    orWith: { anyOf: ["create-tasks"], feature: "tasks" },
    feature: "requirements",
  },
] satisfies MenuEntry[];
