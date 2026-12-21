import { taskReminderHandlers } from "../../task-reminders.ts";
import type { Work } from "../handlers.ts";

export default {
  // Three days before a task is due, and the day after: tell who hasn't done it.
  handlers: taskReminderHandlers(),
} satisfies Work;
