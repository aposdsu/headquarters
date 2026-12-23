import { catchUpDuesTasks } from "../../dues-tasks.ts";
import type { Work } from "../handlers.ts";

export default {
  daily: [
    // A dues task for every term with dues, in step with what members paid.
    { order: 45, task: ({ db }) => catchUpDuesTasks(db) },
  ],
} satisfies Work;
