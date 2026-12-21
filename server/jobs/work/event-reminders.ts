import { eventReminderHandlers } from "../../event-reminders.ts";
import type { Work } from "../handlers.ts";

export default {
  // The evening before, or hours before, an event: tell the members signed up.
  handlers: eventReminderHandlers(),
} satisfies Work;
