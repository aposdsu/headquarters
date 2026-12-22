import { calendarShareHandlers } from "../../google/calendar-share.ts";
import type { Work } from "../handlers.ts";

export default {
  // Sharing a chapter calendar with people by email, and stopping.
  handlers: calendarShareHandlers(),
} satisfies Work;
