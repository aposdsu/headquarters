import { UUID_SOURCE } from "../lib/uuid.ts";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { dayDate, daysBetween } from "../lib/term-dates.ts";
import { reachedMembers } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import {
  chapterDayStart,
  chapterTimeOnDay,
  chapterToday,
} from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { taskCompletions, tasks, taskSubmissions } from "./db/schema.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { moveWaitingJobs, timeJob } from "./jobs/schedule.ts";
import type { About, Words } from "./notifications/late.ts";
import type { NotificationAction } from "./notifications/model.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { withNotificationsOn } from "./notifications/switch.ts";
import { loadAudience } from "./tasks.ts";
import { allIn } from "./in-turn.ts";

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
const DAY = 24 * 60 * 60 * 1000;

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
    task.how === "dues" ? null : sendTime(DUE_KIND, task.dueOn, timeZone),
  );
  await timed(OVERDUE_KIND, sendTime(OVERDUE_KIND, task.dueOn, timeZone));
}

/** When a task's reminder goes: before its due date, or the day after it. */
const sendTime = (kind: string, dueOn: string, timeZone: string) =>
  chapterTimeOnDay(
    dueOn,
    timeZone,
    SEND_HOUR,
    kind === DUE_KIND ? -DAYS_BEFORE : 1,
  );

/** Moves the reminders already waiting, after the chapter's time zone changed. */
export async function moveTaskReminders(tx: Database): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  await moveWaitingJobs(tx, [DUE_KIND, OVERDUE_KIND], async (job) => {
    const { taskId } = payload.parse(job.payload);
    const [task] = await tx
      .select({ dueOn: tasks.dueOn })
      .from(tasks)
      .where(eq(tasks.id, taskId));
    return task ? { due: sendTime(job.kind, task.dueOn, timeZone) } : null;
  });
}

/**
 * What the reminder before a task is due says today, or null once that day
 * has passed.
 */
function dueWords(
  task: { title: string; dueOn: string },
  timeZone: string,
): Words | null {
  const today = chapterToday(timeZone);
  const days = daysBetween(today, task.dueOn);
  if (days < 0) return null;
  const day = dayDate(task.dueOn);
  const when =
    days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  return {
    text: [
      { text: task.title, bold: true },
      { text: ` is due ${when} (${day}).` },
    ],
    subject: `${task.title} is due ${day}`.slice(0, SUBJECT_MAX),
    trueUntil: chapterDayStart(today, timeZone, 1),
    push: {
      text: `${task.title} is due ${day}.`,
      // A phone that's off for longer than a day finds it in HQ instead.
      until: new Date(
        Math.min(
          chapterDayStart(task.dueOn, timeZone, 1).getTime(),
          now().getTime() + DAY,
        ),
      ),
    },
  };
}

/**
 * What a reminder made earlier says now, or null once they've done the task or
 * sent its form in.
 */
export async function taskReminderNow(
  db: Database,
  { memberId, href }: About,
): Promise<Words | null> {
  const taskId = new RegExp(`^/tasks/(${UUID_SOURCE})$`, "i").exec(
    href ?? "",
  )?.[1];
  if (!taskId) return null;
  const [task] = await db
    .select({
      title: tasks.title,
      dueOn: tasks.dueOn,
      doneBy: taskCompletions.memberId,
      sentBy: taskSubmissions.memberId,
    })
    .from(tasks)
    .leftJoin(
      taskCompletions,
      and(
        eq(taskCompletions.taskId, tasks.id),
        eq(taskCompletions.memberId, memberId),
      ),
    )
    .leftJoin(
      taskSubmissions,
      and(
        eq(taskSubmissions.taskId, tasks.id),
        eq(taskSubmissions.memberId, memberId),
        eq(taskSubmissions.state, "submitted"),
        // Changed since from a form, it's theirs to do again.
        eq(tasks.how, "form"),
      ),
    )
    .where(eq(tasks.id, taskId));
  if (!task || task.doneBy || task.sentBy) return null;
  return dueWords(task, (await getChapterSettings(db)).timeZone);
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
        const { timeZone } = await getChapterSettings(tx);
        const due = kind === DUE_KIND ? dueWords(task, timeZone) : null;
        // So late that it's overdue, which has its own reminder.
        if (kind === DUE_KIND && !due) return false;
        const [forThem, done, waiting] = await allIn(tx, [
          async () =>
            reachedMembers(tx, await loadAudience(tx, taskId), task.termId),
          async () =>
            tx
              .select({ memberId: taskCompletions.memberId })
              .from(taskCompletions)
              .where(eq(taskCompletions.taskId, taskId)),
          async () =>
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
          // One of each a member for each due date, however often it's saved.
          key: `${kind}:${taskId}:${task.dueOn}`,
          category: "tasks",
          kind,
          icon: kind === DUE_KIND ? "clock" : "circle-alert",
          text: due?.text ?? [
            { text: task.title, bold: true },
            { text: ` was due ${day}.` },
          ],
          trueUntil: due?.trueUntil,
          push: due?.push,
          href: `/tasks/${taskId}`,
          actions,
          email: {
            subject:
              due?.subject ?? `Overdue: ${task.title}`.slice(0, SUBJECT_MAX),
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
