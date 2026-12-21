import { createCloseReminderTask } from "../../notifications/close-reminders.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // Events nobody has closed, the day after and again on day 5.
    { order: 90, task: createCloseReminderTask() },
  ],
} satisfies Work;
