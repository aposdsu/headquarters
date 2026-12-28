import type { FeatureEntry } from "../list.ts";

export default {
  order: 180,
  area: "terms",
  name: "form-builder",
  label: "Form builder",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Tasks done by a form: building its questions, members filling it in, and sending answers",
  // The editor, the form members fill in, one member's answers and the files in
  // them; the task's
  // own pages stay with Tasks (the longer path wins).
  paths: [
    "/tasks/*/form",
    "/tasks/*/answer",
    "/tasks/*/members/*",
    "/tasks/*/files/*",
  ],
} as const satisfies FeatureEntry;
