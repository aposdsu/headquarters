import {
  checkDatabaseHours,
  databaseHoursHandlers,
} from "../../database-hours.ts";
import { createErrorClient } from "../../errors.ts";
import type { Work } from "../handlers.ts";

export default {
  // The database-hours alert's emails.
  handlers: databaseHoursHandlers(),
  daily: [
    // The month's database hours against the free plan.
    {
      order: 130,
      task: checkDatabaseHours({ errors: createErrorClient(process.env) }),
    },
  ],
} satisfies Work;
