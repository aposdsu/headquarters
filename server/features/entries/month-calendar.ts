import type { FeatureEntry } from "../list.ts";

export default {
  order: 260,
  area: "events",
  name: "month-calendar",
  label: "Calendar views",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "Day, Week and Month on the Events page, Filter, the summary boxes and calendar colors",
  // The Events page and its List view are always there; /calendar opens it
  // in the member's last view. Chapter calendars and who sees each come
  // with it.
  paths: ["/calendar", "/settings/chapter/calendars"],
} as const satisfies FeatureEntry;
