import { UUID_SOURCE } from "../../lib/uuid.ts";
import { InvalidInput } from "../actions/define.ts";
import { tickTaskDone } from "../actions/tasks.ts";
import type { Database } from "../db/index.ts";
import {
  eventOfOffer,
  giveUpPlace,
  lockEvent,
  takeHeldSpot,
} from "../waitlist.ts";
import type { NotificationAction } from "./model.ts";

// What a row's buttons do besides recording that they were used. The
// code that sends a notification with a button registers what the button
// does here: "accept-spot" takes the held spot, "mark-done" ticks the task.
// It runs inside actOnNotification's transaction, so a failure leaves the
// button unused.

export type Effect = (ctx: {
  tx: Database;
  memberId: string;
  notification: { id: string; kind: string; href: string | null };
}) => Promise<void>;

/**
 * The event a spot offer is about, locked. Every offer links to its event;
 * a row that doesn't holds no spot, so its button only records the answer.
 */
async function offeredEvent(tx: Database, href: string | null) {
  const eventId = eventOfOffer(href);
  if (eventId) await lockEvent(tx, eventId);
  return eventId;
}

/** The task a reminder is about, from its link. */
export function taskOfReminder(href: string | null): string | null {
  return (
    new RegExp(`^/tasks/(${UUID_SOURCE})$`, "i").exec(href ?? "")?.[1] ?? null
  );
}

export const effects: Partial<Record<NotificationAction, Effect>> = {
  "mark-done": async ({ tx, memberId, notification }) => {
    // A row that doesn't link to a task has nothing to tick.
    const taskId = taskOfReminder(notification.href);
    if (taskId) await tickTaskDone(tx, taskId, memberId);
  },
  "accept-spot": async ({ tx, memberId, notification }) => {
    const eventId = await offeredEvent(tx, notification.href);
    if (!eventId) return;
    if (!(await takeHeldSpot(tx, eventId, memberId, "notification"))) {
      throw new InvalidInput(
        "",
        "This spot isn't held for you anymore. Reload the page to see where you stand.",
      );
    }
  },
  "decline-spot": async ({ tx, memberId, notification }) => {
    const eventId = await offeredEvent(tx, notification.href);
    if (!eventId) return;
    const { was } = await giveUpPlace(tx, eventId, memberId, "notification");
    if (was !== "held") {
      throw new InvalidInput(
        "",
        "No spot is held for you. Reload the page to see where you stand.",
      );
    }
  },
};
