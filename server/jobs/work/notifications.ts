import { createNotificationEmailHandler } from "../../notifications/email.ts";
import { createPushHandler } from "../../notifications/push.ts";
import { deleteOldNotifications } from "../../notifications/retention.ts";
import { deleteFinishedDeliveries } from "../retention.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The email that goes with a notification.
    "notification-email": createNotificationEmailHandler(),
    // The push that goes with a notification.
    push: createPushHandler(),
  },
  daily: [
    // Notifications older than the 12 months the page shows.
    {
      order: 30,
      task: async ({ db }) => void (await deleteOldNotifications(db)),
    },
    // The jobs that sent their emails and pushes, a month after they went.
    { order: 37, task: ({ db }) => deleteFinishedDeliveries(db) },
  ],
} satisfies Work;
