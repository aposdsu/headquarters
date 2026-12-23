import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { dayDate } from "../lib/term-dates.ts";
import { reachedMembers } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterTimeOnDay } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { taskCompletions, tasks, taskSubmissions } from "./db/schema.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { timeJob } from "./jobs/schedule.ts";
import type { NotificationAction } from "./notifications/model.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { withNotificationsOn } from "./notifications/switch.ts";
import { loadAudience } from "./tasks.ts";

// The reminders about a task: one job 3 days before it's due and one the day
// after, each telling the members it's for who still have something to do: not
// those who did it, or whose form waits for approval. The dues task
// has only the second: the dues reminder covers the first.

const DUE_KIND = "task-due";
const OVERDUE_KIND = "task-overdue";
const SUBJECT_MAX = 200;

/** The hour of the day, in the chapter's time zone, the reminders go. */
const SEND_HOUR = 9;
const DAYS_BEFORE = 3;

const payload = z.object({ taskId: z.uuid() });

/**
 * Makes or moves a task's two reminder jobs for its due date. Call it inside
 * the action that saves the task. A reminder whose time has passed gets no job.
 */
export async function timeTaskReminders(
  tx: Database,
  task: { id: string; dueOn: string; how: string },
): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  const timed = (kind: string, due: Date | null) =>
    timeJob(tx, getQStash(), {
      key: `${kind}:${task.id}`,
      kind,
      payload: { taskId: task.id },
      timing: "reminder",
      due,
    });
  await timed(
    DUE_KIND,
    task.how === "dues"
      ? null
      : chapterTimeOnDay(task.dueOn, timeZone, SEND_HOUR, -DAYS_BEFORE),
  );
  await timed(
    OVERDUE_KIND,
    chapterTimeOnDay(task.dueOn, timeZone, SEND_HOUR, 1),
  );
}

/** The handlers for "task-due" and "task-overdue" jobs. */
export function taskReminderHandlers(): Handlers {
  const handler =
    (kind: typeof DUE_KIND | typeof OVERDUE_KIND): Handlers[string] =>
    async ({ payload: raw, db }) => {
      const { taskId } = payload.parse(raw);
      const queued = await db.transaction(async (tx) => {
        const [task] = await tx
          .select()
          .from(tasks)
          .where(eq(tasks.id, taskId));
        // Deleted since; the dues task has no reminder before it's due.
        if (!task || (kind === DUE_KIND && task.how === "dues")) return false;
        const [forThem, done, waiting] = await Promise.all([
          reachedMembers(tx, await loadAudience(tx, taskId), task.termId),
          tx
            .select({ memberId: taskCompletions.memberId })
            .from(taskCompletions)
            .where(eq(taskCompletions.taskId, taskId)),
          task.how === "form"
            ? tx
                .select({ memberId: taskSubmissions.memberId })
                .from(taskSubmissions)
                .where(
                  and(
                    eq(taskSubmissions.taskId, taskId),
                    eq(taskSubmissions.state, "submitted"),
                  ),
                )
            : [],
        ]);
        const finished = new Set([...done, ...waiting].map((d) => d.memberId));
        const memberIds = await withNotificationsOn(
          tx,
          forThem.filter((id) => !finished.has(id)),
        );
        const day = dayDate(task.dueOn);
        // Members tick their own; HQ ticks the dues task off by itself.
        const actions: NotificationAction[] =
          task.how === "tick" ? ["mark-done"] : [];
        await sendNotificationToMembers(tx, memberIds, {
          key: `${kind}:${taskId}`,
          category: "tasks",
          kind,
          icon: kind === DUE_KIND ? "clock" : "circle-alert",
          text:
            kind === DUE_KIND
              ? [
                  { text: task.title, bold: true },
                  { text: ` is due in ${DAYS_BEFORE} days (${day}).` },
                ]
              : [
                  { text: task.title, bold: true },
                  { text: ` was due ${day}.` },
                ],
          href: `/tasks/${taskId}`,
          actions,
          email: {
            subject: (kind === DUE_KIND
              ? `${task.title} is due ${day}`
              : `Overdue: ${task.title}`
            ).slice(0, SUBJECT_MAX),
          },
        });
        return queuedWorkIn(tx);
      });
      if (queued) await deliverSoon();
    };
  return {
    [DUE_KIND]: handler(DUE_KIND),
    [OVERDUE_KIND]: handler(OVERDUE_KIND),
  };
}
