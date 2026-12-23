import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { dayDate } from "../lib/term-dates.ts";
import type { Database } from "./db/index.ts";
import { notifications, taskCompletions } from "./db/schema.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";

// Telling members a task was added for them, and keeping what they were told
// in step with whether it's done.

/** An email's subject can't be longer than the email handler accepts. */
const SUBJECT_MAX = 200;

/** What members are told about a task to do: added, due soon and overdue. */
export const TASK_KINDS = ["task-added", "task-due", "task-overdue"];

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

/** Takes a task's unused "Mark as done" off this member's rows, once it can't work for them. */
export async function removeTaskButtons(
  tx: Database,
  taskId: string,
  memberId: string,
): Promise<void> {
  await tx
    .update(notifications)
    .set({ actions: [] })
    .where(
      and(
        eq(notifications.memberId, memberId),
        hasTaskButton(taskId),
        isNull(notifications.actionDone),
      ),
    );
}

/**
 * Gives "Mark as done" to the rows about a task of members who can tick it, and
 * takes it off everyone else's, after the task, or who it's for, changed.
 * `reached` is who it's for now: nobody, once it's deleted.
 */
export async function settleTaskButtons(
  tx: Database,
  task: { id: string; how: string },
  reached: readonly string[],
): Promise<void> {
  const about = and(
    eq(notifications.href, `/tasks/${task.id}`),
    inArray(notifications.kind, TASK_KINDS),
  );
  const can = task.how === "tick" ? [...reached] : [];
  await tx
    .update(notifications)
    .set({ actions: [], actionDone: null })
    .where(and(about, notInArray(notifications.memberId, can)));
  await tx
    .update(notifications)
    .set({
      actions: ["mark-done"],
      actionDone: sql`case when exists (
        select 1 from ${taskCompletions}
        where ${taskCompletions.taskId} = ${task.id}
          and ${taskCompletions.memberId} = ${notifications.memberId}
      ) then 'mark-done' end`,
    })
    .where(and(about, inArray(notifications.memberId, can)));
}
