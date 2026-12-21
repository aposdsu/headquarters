import {
  createWeeklyEventsTask,
  weeklyEventsHandlers,
} from "../../email/weekly-events.ts";
import type { Work } from "../handlers.ts";

export default {
  // The Sunday email of the coming week's events.
  handlers: weeklyEventsHandlers(),
  daily: [
    // The coming Sunday's email of the week's events, scheduled.
    { order: 100, task: createWeeklyEventsTask() },
  ],
} satisfies Work;
