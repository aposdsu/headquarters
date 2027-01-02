import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import { type Database } from "../../db/index.ts";
import { taskCompletions, tasks, terms } from "../../db/schema.ts";
import { can } from "../../permissions/check.ts";
import { matchTaskButtons } from "../../task-notices.ts";
import { closesOn, isTaskFor, taskToday } from "../../tasks.ts";
import { Closed, defineAction, Forbidden, NotFound } from "../define.ts";
import { FEATURE } from "./task-fields.ts";

/** The task for ticking, refusing a member it isn't for and a closed task. */
async function forTicking(tx: Database, taskId: string, memberId: string) {
  const [task] = await tx
    .select({
      id: tasks.id,
      title: tasks.title,
      how: tasks.how,
      dueOn: tasks.dueOn,
      endsOn: terms.endsOn,
    })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .where(and(eq(tasks.id, taskId), ne(tasks.how, "transition")));
  if (!task) throw new NotFound("That task");
  // A dues task ticks itself off, and a form task is done once its answers
  // are approved; nobody ticks or unticks either.
  if (task.how === "dues" || task.how === "form") throw new Forbidden();
  if (!(await isTaskFor(tx, task.id, memberId))) throw new Forbidden();
  if ((await taskToday(tx)) > closesOn(task.dueOn, task.endsOn)) {
    throw new Closed("That task");
  }
  return task;
}

/** Why a member can't tick a task off: it's gone, it isn't for them, it closed, or it's done another way now. */
export type NotTickable = "deleted" | "not-for-you" | "closed" | "changed";

export async function whyNotTickable(
  tx: Database,
  taskId: string,
  memberId: string,
): Promise<NotTickable | null> {
  try {
    await forTicking(tx, taskId, memberId);
    return null;
  } catch (error) {
    if (error instanceof NotFound) return "deleted";
    if (error instanceof Closed) return "closed";
    if (!(error instanceof Forbidden)) throw error;
    return (await isTaskFor(tx, taskId, memberId)) ? "changed" : "not-for-you";
  }
}

/** Ticks a task off for a member it's for, and says whether that changed anything. */
export async function tickTaskDone(
  tx: Database,
  taskId: string,
  memberId: string,
) {
  const task = await forTicking(tx, taskId, memberId);
  const added = await tx
    .insert(taskCompletions)
    .values({ taskId: task.id, memberId })
    .onConflictDoNothing()
    .returning({ taskId: taskCompletions.taskId });
  await matchTaskButtons(tx, task.id, memberId, true);
  return { id: task.id, title: task.title, changed: added.length > 0 };
}

export const markTaskDone = defineAction({
  name: "tasks.mark-done",
  input: z.object({ id: z.uuid() }),
  // A member the task is for; checked against the task in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: ({ tx, actor, input }) => tickTaskDone(tx, input.id, actor.memberId),
  audit: (_input, task) =>
    task.changed
      ? {
          summary: "Marked a task done",
          recordType: "task",
          recordId: task.id,
          recordName: task.title,
        }
      : null,
});

export const markTaskNotDone = defineAction({
  name: "tasks.mark-not-done",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const task = await forTicking(tx, input.id, actor.memberId);
    const removed = await tx
      .delete(taskCompletions)
      .where(
        and(
          eq(taskCompletions.taskId, task.id),
          eq(taskCompletions.memberId, actor.memberId),
        ),
      )
      .returning({ taskId: taskCompletions.taskId });
    await matchTaskButtons(tx, task.id, actor.memberId, false);
    return { id: task.id, title: task.title, changed: removed.length > 0 };
  },
  audit: (_input, task) =>
    task.changed
      ? {
          summary: "Marked a task not done",
          recordType: "task",
          recordId: task.id,
          recordName: task.title,
        }
      : null,
});
