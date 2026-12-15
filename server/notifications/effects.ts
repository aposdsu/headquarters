import type { Database } from "../db/index.ts";
import type { NotificationAction } from "./model.ts";

// What a row's buttons do besides recording that they were used. The
// ticket that sends a notification with a button registers what the button
// does here: "accept-spot" takes the held spot, "mark-done" ticks the task.
// It runs inside actOnNotification's transaction, so a failure leaves the
// button unused.

export type Effect = (ctx: {
  tx: Database;
  memberId: string;
  notification: { id: string; kind: string; href: string | null };
}) => Promise<void>;

export const effects: Partial<Record<NotificationAction, Effect>> = {};
