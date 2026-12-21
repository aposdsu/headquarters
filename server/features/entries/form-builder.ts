import type { FeatureEntry } from "../list.ts";

export default {
  order: 230,
  name: "form-builder",
  label: "Form builder",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Tasks done by a form: building its questions, members filling it in, and sending answers",
  // The editor and the form members fill in; the task's own pages stay with
  // Tasks (the longer path wins).
  paths: ["/tasks/*/form", "/tasks/*/answer"],
} as const satisfies FeatureEntry;
