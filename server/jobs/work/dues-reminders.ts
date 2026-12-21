import { duesReminderHandlers } from "../../dues-reminders.ts";
import type { Work } from "../handlers.ts";

export default {
  // A week before a term's dues are due: tell the members who still owe them.
  handlers: duesReminderHandlers(),
} satisfies Work;
