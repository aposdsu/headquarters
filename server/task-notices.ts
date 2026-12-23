import { and, eq, isNull, sql } from "drizzle-orm";
import { dayDate } from "../lib/term-dates.ts";
import type { Database } from "./db/index.ts";
import { notifications } from "./db/schema.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";

// Telling members a task was added for them, and keeping what they were told
// in step with whether it's done.

/** An email's subject can't be longer than the email handler accepts. */
const SUBJECT_MAX = 200;

/**
 * Tells these members a task was added, once each: asking again for a member
 * who was told changes nothing. Dues and handover tasks are HQ's own, and
 * something else already tells the member (the dues reminder, the handover),
 * so they send nothing.
 */
export async function notifyTaskAdded(
  tx: Database,
  task: { id: string; title: string; dueOn: string; how: string },
  memberIds: readonly string[],
): Promise<void> {
  if (task.how === "dues" || task.how === "transition") return;
  await sendNotificationToMembers(tx, [...memberIds], {
    key: `task-added:${task.id}`,
    category: "tasks",
    kind: "task-added",
    icon: "list-checks",
    text: [
      { text: "New task: " },
      { text: task.title, bold: true },
      { text: `, due ${dayDate(task.dueOn)}.` },
    ],
    href: `/tasks/${task.id}`,
    // Members tick only this kind themselves.
    actions: task.how === "tick" ? ["mark-done"] : [],
    email: { subject: `New task: ${task.title}`.slice(0, SUBJECT_MAX) },
  });
}

const hasTaskButton = (taskId: string) =>
  and(
    eq(notifications.href, `/tasks/${taskId}`),
    sql`'mark-done' = any(${notifications.actions})`,
  );

/**
 * A task's "Mark as done" buttons, on this member's notices and reminders about
 * it, read as used once it's done, wherever they marked it. Marked not done, the
 * buttons are back.
 */
export async function matchTaskButtons(
  tx: Database,
  taskId: string,
  memberId: string,
  done: boolean,
): Promise<void> {
  await tx
    .update(notifications)
    .set({ actionDone: done ? "mark-done" : null })
    .where(
      and(
        eq(notifications.memberId, memberId),
        hasTaskButton(taskId),
        done
          ? isNull(notifications.actionDone)
          : eq(notifications.actionDone, "mark-done"),
      ),
    );
}

/** Takes a task's "Mark as done" off everyone's rows, once members can't tick it themselves. */
export async function removeTaskButtons(
  tx: Database,
  taskId: string,
): Promise<void> {
  await tx
    .update(notifications)
    .set({ actions: [], actionDone: null })
    .where(hasTaskButton(taskId));
}
