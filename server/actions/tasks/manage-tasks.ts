import { randomUUID } from "node:crypto";
import { and, eq, ne, notInArray } from "drizzle-orm";
import { z } from "zod";
import { members, taskCompletions, tasks } from "../../db/schema.ts";
import { reachedMembers } from "../../audience.ts";
import { notifyTaskAdded, settleTaskButtons } from "../../task-notices.ts";
import { timeTaskReminders } from "../../task-reminders.ts";
import { deleteTaskUploads } from "../../task-uploads.ts";
import { loadAudience } from "../../tasks.ts";
import { defineAction, NotFound } from "../define.ts";
import {
  FEATURE,
  checkHow,
  columns,
  needTerm,
  refuseDuesTask,
  saveAudience,
  taskFields,
} from "./task-fields.ts";
import { approvedFor } from "./view-tasks.ts";

export const createTask = defineAction({
  name: "tasks.create",
  // The id is the form's idempotency key, so a double submit makes one task.
  input: taskFields.extend({ id: z.uuid().optional() }),
  permission: "create-tasks",
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, id));
    if (existing) return { id, title: input.title, created: false };
    await needTerm(tx, input.termId);
    await checkHow(tx, actor.memberId, input, false);
    await tx.insert(tasks).values({
      id,
      ...columns(input),
      createdByMemberId: actor.memberId,
    });
    await saveAudience(tx, id, input.audience);
    await notifyTaskAdded(
      tx,
      { id, title: input.title, dueOn: input.dueOn, how: input.how },
      await reachedMembers(tx, input.audience, input.termId),
    );
    await timeTaskReminders(tx, {
      id,
      dueOn: input.dueOn,
      how: input.how,
    });
    return { id, title: input.title, created: true };
  },
  audit: (_input, task) =>
    task.created
      ? {
          summary: "Created a task",
          recordType: "task",
          recordId: task.id,
          recordName: task.title,
        }
      : null,
});

export const updateTask = defineAction({
  name: "tasks.update",
  input: taskFields.extend({ id: z.uuid() }),
  permission: "create-tasks",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await needTerm(tx, input.termId);
    await refuseDuesTask(tx, input.id);
    const [before] = await tx
      .select({ termId: tasks.termId, how: tasks.how })
      .from(tasks)
      .where(eq(tasks.id, input.id));
    if (!before) throw new NotFound("That task");
    await checkHow(tx, actor.memberId, input, before.how === "form");
    const reachedBefore = new Set(
      await reachedMembers(tx, await loadAudience(tx, input.id), before.termId),
    );
    const [task] = await tx
      .update(tasks)
      .set(columns(input))
      .where(and(eq(tasks.id, input.id), ne(tasks.how, "transition")))
      .returning({
        id: tasks.id,
        title: tasks.title,
        dueOn: tasks.dueOn,
        how: tasks.how,
      });
    if (!task) throw new NotFound("That task");
    await saveAudience(tx, task.id, input.audience);
    // A form task is done by approval alone: earlier ticks don't count, and
    // members approved when it was a form before are done, even if they
    // unticked it since.
    if (task.how === "form" && before.how !== "form") {
      const approved = await approvedFor(tx, task.id);
      await tx.delete(taskCompletions).where(
        and(
          eq(taskCompletions.taskId, task.id),
          notInArray(
            taskCompletions.memberId,
            approved.map((a) => a.memberId),
          ),
        ),
      );
      if (approved.length) {
        await tx
          .insert(taskCompletions)
          .values(
            approved.map((a) => ({
              taskId: task.id,
              memberId: a.memberId,
              doneAt: a.decidedAt ?? undefined,
            })),
          )
          .onConflictDoNothing();
      }
    }
    // Only the members the change adds are told; the rest were told before.
    const reached = await reachedMembers(tx, input.audience, input.termId);
    await notifyTaskAdded(
      tx,
      task,
      reached.filter((id) => !reachedBefore.has(id)),
    );
    await settleTaskButtons(tx, task, reached);
    await timeTaskReminders(tx, task);
    return { id: task.id, title: task.title };
  },
  audit: (_input, task) => ({
    summary: "Changed a task",
    recordType: "task",
    recordId: task.id,
    recordName: task.title,
  }),
});

export const deleteTask = defineAction({
  name: "tasks.delete",
  input: z.object({ id: z.uuid() }),
  permission: "create-tasks",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await refuseDuesTask(tx, input.id);
    // Its audience and who did it go with it.
    const [task] = await tx
      .delete(tasks)
      .where(and(eq(tasks.id, input.id), ne(tasks.how, "transition")))
      .returning({ id: tasks.id, title: tasks.title, how: tasks.how });
    if (!task) throw new NotFound("That task");
    await settleTaskButtons(tx, task, []);
    await deleteTaskUploads(tx, task.id, actor.memberId);
    return task;
  },
  audit: (_input, task) => ({
    summary: "Deleted a task",
    recordType: "task",
    recordId: task.id,
    recordName: task.title,
  }),
});
