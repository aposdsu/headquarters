import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import { members, taskSubmissions, tasks } from "../../db/schema.ts";
import { holdMembership } from "../../members/lock.ts";
import { loadMemberNames } from "../../members/name.ts";
import { sendNotification } from "../../notifications/send.ts";
import { can } from "../../permissions/check.ts";
import {
  askedQuestions,
  cleanAnswer,
  fileAnswersOf,
  isFileAnswer,
  MAX_FILE_NAME,
  MAX_OPTIONS,
  MAX_PARAGRAPH,
  type Answers,
} from "../../task-form-model.ts";
import {
  deleteUploadsOf,
  UPLOAD_DELETED,
  uploadsOf,
  usableUploads,
} from "../../task-uploads.ts";
import { loadForm } from "../../tasks.ts";
import { Closed, defineAction, Forbidden, InvalidInput } from "../define.ts";
import { UPLOAD_AGAIN } from "./save-form.ts";
import { forAnswering, lockAnswers } from "./task-form-uploads.ts";

export const submitForm = defineAction({
  name: "tasks.submit-form",
  input: z.object({
    taskId: z.uuid(),
    // By question id; what doesn't fit its question counts as left empty.
    answers: z.record(
      z.string().max(64),
      z.union([
        z.string().max(MAX_PARAGRAPH),
        z.array(z.string().max(500)).max(MAX_OPTIONS),
        z.object({
          fileId: z.uuid(),
          name: z.string().trim().min(1).max(MAX_FILE_NAME),
        }),
      ]),
    ),
  }),
  // A member the task is for; checked against the task in `run`.
  permission: "any-member",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    // Held first, so nothing they send outlasts their account being deleted.
    if (!(await holdMembership(tx, [actor.memberId])).length) {
      throw new Forbidden();
    }
    const task = await forAnswering(tx, input.taskId, actor.memberId);
    const owner = { taskId: task.id, memberId: actor.memberId };
    // Sends from two tabs take turns, so neither keeps a file the other deletes.
    await lockAnswers(tx, uploadsOf(task.id, actor.memberId));

    const form = await loadForm(tx, task.id);
    const given: Answers = {};
    for (const q of form.questions) {
      const answer = cleanAnswer(q, input.answers[q.id]);
      if (answer !== null) given[q.id] = answer;
    }
    // Only the sections these answers lead through count: a question in a
    // skipped one is never required, and an answer to it isn't kept.
    const answers: Answers = {};
    const empty: Record<string, string[]> = {};
    for (const q of askedQuestions(form.sections, form.questions, given)) {
      const answer = given[q.id];
      if (answer !== undefined) answers[q.id] = answer;
      else if (q.required) empty[q.id] = ["Answer this question."];
    }
    const [firstEmpty] = Object.keys(empty);
    if (firstEmpty) {
      throw new InvalidInput(firstEmpty, "Answer this question.", empty);
    }

    const [before] = await tx
      .select({
        state: taskSubmissions.state,
        submittedAt: taskSubmissions.submittedAt,
        answers: taskSubmissions.answers,
      })
      .from(taskSubmissions)
      .where(
        and(
          eq(taskSubmissions.taskId, task.id),
          eq(taskSubmissions.memberId, actor.memberId),
        ),
      );
    if (before?.state === "approved") throw new Closed("Those answers");
    // A file already sent can be sent again, even once it's been deleted: the
    // record of it stays. Any other has to be one they've just uploaded.
    const had = new Map(
      fileAnswersOf((before?.answers ?? {}) as Answers).map((f) => [
        f.fileId,
        f,
      ]),
    );
    const usable = await usableUploads(
      tx,
      owner,
      fileAnswersOf(answers).map((f) => f.fileId),
    );
    const unusable: Record<string, string[]> = {};
    for (const [id, answer] of Object.entries(answers)) {
      if (!isFileAnswer(answer)) continue;
      const sentBefore = had.get(answer.fileId);
      if (sentBefore) answers[id] = sentBefore;
      else if (!usable.has(answer.fileId)) unusable[id] = [UPLOAD_AGAIN];
    }
    const [firstUnusable] = Object.keys(unusable);
    if (firstUnusable) {
      throw new InvalidInput(firstUnusable, UPLOAD_AGAIN, unusable);
    }
    const at = now();
    // One submission a member: sending again replaces it, unless it's approved.
    const [sent] = await tx
      .insert(taskSubmissions)
      .values({
        taskId: task.id,
        memberId: actor.memberId,
        answers,
        state: "submitted",
        submittedAt: at,
      })
      .onConflictDoUpdate({
        target: [taskSubmissions.taskId, taskSubmissions.memberId],
        set: {
          answers,
          state: "submitted",
          submittedAt: at,
          decidedByMemberId: null,
          decidedAt: null,
          note: null,
        },
        setWhere: ne(taskSubmissions.state, "approved"),
      })
      .returning({ memberId: taskSubmissions.memberId });
    if (!sent) throw new Closed("Those answers");
    // Replaced files, and any the answers no longer lead to.
    await deleteUploadsOf(
      tx,
      owner,
      actor.memberId,
      UPLOAD_DELETED.unused,
      fileAnswersOf(answers).map((f) => f.fileId),
    );

    // The approver is told of each new submission, not of every edit made
    // while it waits.
    if (
      task.approverMemberId &&
      task.approverMemberId !== actor.memberId &&
      before?.state !== "submitted"
    ) {
      const sender = (await loadMemberNames(tx, [actor.memberId])).get(
        actor.memberId,
      );
      await sendNotification(tx, {
        // One per answer sent in a row, so a send repeated at once tells once.
        key: `form-to-approve:${task.id}:${actor.memberId}:${before?.submittedAt.getTime() ?? 0}`,
        memberId: task.approverMemberId,
        category: "tasks",
        kind: "form-to-approve",
        icon: "clipboard-list",
        text: [
          { text: sender?.name ?? "A member", bold: true },
          { text: " sent " },
          { text: task.title, bold: true },
          { text: " for your approval." },
        ],
        href: `/tasks/${task.id}/members/${actor.memberId}`,
        email: {
          subject: `${task.title} from ${sender?.name ?? "a member"} is waiting for you`,
        },
      });
    }
    return { id: task.id, title: task.title };
  },
  audit: (_input, task) => ({
    summary: "Sent answers to a form",
    recordType: "task",
    recordId: task.id,
    recordName: task.title,
  }),
});
