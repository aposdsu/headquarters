import { createNotificationEmailHandler } from "../../notifications/email.ts";
import { deleteOldNotifications } from "../../notifications/retention.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The email that goes with a notification.
    "notification-email": createNotificationEmailHandler(),
  },
  daily: [
    // Notifications older than the 12 months the page shows.
    {
      order: 30,
      task: async ({ db }) => void (await deleteOldNotifications(db)),
    },
  ],
} satisfies Work;
