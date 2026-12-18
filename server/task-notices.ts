import { dayDate } from "../lib/term-dates.ts";
import type { Database } from "./db/index.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";

// Telling members a task was added for them.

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
    email: { subject: `New task: ${task.title}`.slice(0, SUBJECT_MAX) },
  });
}
