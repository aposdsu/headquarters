import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type Database } from "../../db/index.ts";
import {
  members,
  storedFiles,
  taskQuestions,
  taskSubmissions,
  tasks,
  terms,
} from "../../db/schema.ts";
import { UPLOAD_TYPES } from "../../../lib/uploads.ts";
import { fileAnswersOf, type Answers } from "../../task-form-model.ts";
import {
  deleteUploads,
  TASK_SUBMISSION,
  UPLOAD_DELETED,
  uploadsOf,
} from "../../task-uploads.ts";
import { closesOn, isTaskFor, taskToday } from "../../tasks.ts";
import {
  Closed,
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
} from "../define.ts";
import { requestTaskUpload } from "../files.ts";

/** The form task a member is filling in, refusing one it isn't for or that has closed. */
export async function forAnswering(
  tx: Database,
  taskId: string,
  memberId: string,
) {
  // Shared, so members send at once while a change to the form waits its turn.
  const [task] = await tx
    .select({
      id: tasks.id,
      title: tasks.title,
      how: tasks.how,
      approverMemberId: tasks.approverMemberId,
      dueOn: tasks.dueOn,
      endsOn: terms.endsOn,
    })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .where(eq(tasks.id, taskId))
    .for("share", { of: tasks });
  if (task?.how !== "form") throw new NotFound("That form");
  if (!(await isTaskFor(tx, task.id, memberId))) throw new Forbidden();
  if ((await taskToday(tx)) > closesOn(task.dueOn, task.endsOn)) {
    throw new Closed("That task");
  }
  return task;
}

/**
 * A link to upload one file for a form's File upload question. The file joins
 * the answers when they're sent; until then nothing points to it.
 */
export const startTaskUpload = defineAction({
  name: "tasks.start-upload",
  input: z.object({
    taskId: z.uuid(),
    contentType: z.enum(UPLOAD_TYPES),
    size: z.int().positive(),
  }),
  // A member the task is for; checked against the task in `run`.
  permission: "any-member",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    const task = await forAnswering(tx, input.taskId, actor.memberId);
    const [asks] = await tx
      .select({ id: taskQuestions.id })
      .from(taskQuestions)
      .where(
        and(eq(taskQuestions.taskId, task.id), eq(taskQuestions.kind, "file")),
      )
      .limit(1);
    if (!asks) throw new NotFound("That question");
    const [sent] = await tx
      .select({ state: taskSubmissions.state })
      .from(taskSubmissions)
      .where(
        and(
          eq(taskSubmissions.taskId, task.id),
          eq(taskSubmissions.memberId, actor.memberId),
        ),
      );
    if (sent?.state === "approved") throw new Closed("Those answers");
    const link = await requestTaskUpload(tx, actor, {
      kind: "task-upload",
      contentType: input.contentType,
      size: input.size,
      belongsToType: TASK_SUBMISSION,
      belongsToId: uploadsOf(task.id, actor.memberId),
    });
    if (link.ok) return link.data;
    if (link.error !== "invalid-input") throw new Forbidden();
    throw new InvalidInput(
      "size",
      link.fieldErrors.size?.[0] ?? "",
      link.fieldErrors,
    );
  },
  // Starting the upload writes its own entry.
  audit: () => null,
});

/** Holds one member's answers to a task, and their uploads, until the end. */
export const lockAnswers = (tx: Database, uploads: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`task-answers:${uploads}`}))`,
  );

/**
 * Deletes a member's own upload that isn't in the answers they sent. One that
 * is goes only when they send again without it.
 */
export const discardTaskUpload = defineAction({
  name: "tasks.discard-upload",
  input: z.object({ fileId: z.uuid() }),
  // Their own uploads only; checked in `run`.
  permission: "any-member",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    const [file] = await tx
      .select({ belongsToId: storedFiles.belongsToId })
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, input.fileId),
          eq(storedFiles.uploadedBy, actor.memberId),
          eq(storedFiles.belongsToType, TASK_SUBMISSION),
          isNull(storedFiles.deletedAt),
        ),
      );
    if (!file) throw new NotFound("That upload");
    await lockAnswers(tx, file.belongsToId);
    const sent = await tx
      .select({ answers: taskSubmissions.answers })
      .from(taskSubmissions)
      .where(
        and(
          eq(taskSubmissions.memberId, actor.memberId),
          eq(
            sql`${taskSubmissions.taskId}::text`,
            file.belongsToId.split(":")[0],
          ),
        ),
      );
    const kept = sent.flatMap((s) => fileAnswersOf(s.answers as Answers));
    if (kept.some((f) => f.fileId === input.fileId)) {
      throw new Closed("That file");
    }
    await deleteUploads(
      tx,
      [input.fileId],
      actor.memberId,
      UPLOAD_DELETED.unused,
    );
    return { fileId: input.fileId };
  },
  audit: (_input, file) => ({
    summary: "Deleted an upload not sent with a form",
    recordType: "stored_file",
    recordId: file.fileId,
    recordName: "task-upload",
  }),
});
