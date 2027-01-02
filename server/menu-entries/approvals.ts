import type { MenuEntry } from "../menu.ts";

// Shown to anyone who can approve at least one kind of item, each kind
// while its own feature is on.
export default [
  {
    group: "Officer",
    order: 5,
    label: "Approvals",
    href: "/approvals",
    icon: "inbox",
    anyOf: [],
    orEditor: true,
    orWith: [
      { anyOf: ["close-events", "edit-all-calendars"], feature: "events" },
      { anyOf: ["publish-blog-posts"], feature: "blog" },
      { anyOf: ["approve-form-answers"], feature: "form-builder" },
    ],
  },
] satisfies MenuEntry[];
