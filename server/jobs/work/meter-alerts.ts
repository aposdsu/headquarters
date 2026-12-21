import { checkMeterAlerts, meterAlertHandlers } from "../../meter-alerts.ts";
import type { Work } from "../handlers.ts";

export default {
  // The emails, jobs and storage alerts' emails.
  handlers: meterAlertHandlers(),
  daily: [
    // Emails, jobs and stored files against their limits.
    { order: 140, task: checkMeterAlerts() },
  ],
} satisfies Work;
