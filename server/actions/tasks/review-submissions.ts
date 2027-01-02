import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import { type Database } from "../../db/index.ts";
import {
  members,
  taskCompletions,
  taskSubmissions,
  tasks,
  terms,
} from "../../db/schema.ts";
import { holdMembership } from "../../members/lock.ts";
import { loadMemberNames } from "../../members/name.ts";
import { sendNotification } from "../../notifications/send.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { isFileAnswer, type Answers } from "../../task-form-model.ts";
import {
  deleteUploads,
  deleteUploadsOf,
  UPLOAD_DELETED,
} from "../../task-uploads.ts";
import {
  getTask,
  listSubmissions,
  loadForm,
  taskToday,
  type Submission,
} from "../../tasks.ts";
import { Closed, defineAction, Forbidden, NotFound } from "../define.ts";
import { allIn } from "../../in-turn.ts";
import { columns } from "./task-fields.ts";
import { downloadInput, whosDoneFile } from "./whos-done-download.ts";
import { TOO_LONG } from "./save-form.ts";

// Reviewing: anyone with "Approve form answers" approves what a member sent or
// sends it back with a note, whoever the task's named approver is.

const submissionInput = z.object({ taskId: z.uuid(), memberId: z.uuid() });

const decisionInput = submissionInput.extend({
  // When the answers on the reviewer's screen were sent.
  submittedAt: z.iso.datetime().optional(),
});

/** One submission, locked so two people deciding at once take turns. */
async function lockSubmission(
  tx: Database,
  { taskId, memberId }: z.output<typeof submissionInput>,
) {
  // The member before their answers, as deleting an account locks them, so
  // the two never wait on each other.
  await holdMembership(tx, [memberId]);
  const [found] = await tx
    .select({
      taskId: tasks.id,
      memberId: taskSubmissions.memberId,
      title: tasks.title,
      deleteUploads: tasks.deleteUploads,
      termEndsOn: terms.endsOn,
      state: taskSubmissions.state,
      submittedAt: taskSubmissions.submittedAt,
      accountDeletedAt: members.deletedAt,
    })
    .from(taskSubmissions)
    .innerJoin(tasks, eq(tasks.id, taskSubmissions.taskId))
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .innerJoin(members, eq(members.id, taskSubmissions.memberId))
    .where(
      and(
        eq(taskSubmissions.taskId, taskId),
        eq(taskSubmissions.memberId, memberId),
      ),
    )
    .for("update", { of: taskSubmissions });
  if (!found) throw new NotFound("Those answers");
  // The answers went with the account, so there's nothing left to decide on.
  if (found.accountDeletedAt) throw new Closed("Those answers");
  const names = await loadMemberNames(tx, [memberId]);
  return { ...found, memberName: names.get(memberId)?.name ?? "a member" };
}

/**
 * Records a decision on answers still waiting for one. Answers sent again
 * since the reviewer opened them are refused, so nobody decides on answers
 * they haven't seen.
 */
async function decide(
  tx: Database,
  actorId: string,
  input: z.output<typeof decisionInput>,
  decision: { state: "approved" | "sent-back"; note: string | null },
) {
  const found = await lockSubmission(tx, input);
  const seen = input.submittedAt && new Date(input.submittedAt).getTime();
  if (
    found.state !== "submitted" ||
    (seen && seen !== found.submittedAt.getTime())
  ) {
    throw new Closed("Those answers");
  }
  const at = now();
  await tx
    .update(taskSubmissions)
    .set({ ...decision, decidedByMemberId: actorId, decidedAt: at })
    .where(
      and(
        eq(taskSubmissions.taskId, found.taskId),
        eq(taskSubmissions.memberId, found.memberId),
      ),
    );
  return { ...found, decidedAt: at };
}

export const approveSubmission = defineAction({
  name: "tasks.approve-submission",
  input: decisionInput,
  permission: "approve-form-answers",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    const sent = await decide(tx, actor.memberId, input, {
      state: "approved",
      note: null,
    });
    await tx
      .insert(taskCompletions)
      .values({ taskId: sent.taskId, memberId: sent.memberId })
      .onConflictDoNothing();
    const filesDeleted =
      sent.deleteUploads === "after-approval"
        ? await deleteUploadsOf(
            tx,
            sent,
            actor.memberId,
            UPLOAD_DELETED.approved,
          )
        : 0;
    if (sent.memberId !== actor.memberId) {
      await sendNotification(tx, {
        key: `form-approved:${sent.taskId}:${sent.memberId}:${sent.decidedAt.getTime()}`,
        memberId: sent.memberId,
        category: "tasks",
        kind: "form-approved",
        icon: "circle-check",
        text: [
          { text: "Your " },
          { text: sent.title, bold: true },
          { text: " was approved." },
        ],
        href: `/tasks/${sent.taskId}`,
        email: { subject: `${sent.title} approved` },
      });
    }
    return { ...sent, filesDeleted };
  },
  audit: (_input, sent) => ({
    summary: "Approved answers to a form",
    recordType: "task",
    recordId: sent.taskId,
    recordName: `${sent.title} for ${sent.memberName}`,
  }),
});

export const sendBackSubmission = defineAction({
  name: "tasks.send-back-submission",
  input: decisionInput.extend({
    note: z
      .string()
      .trim()
      .min(1, "Say what needs to change.")
      .max(500, TOO_LONG),
  }),
  permission: "approve-form-answers",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    const sent = await decide(tx, actor.memberId, input, {
      state: "sent-back",
      note: input.note,
    });
    if (sent.memberId !== actor.memberId) {
      const names = await loadMemberNames(tx, [actor.memberId]);
      await sendNotification(tx, {
        key: `form-sent-back:${sent.taskId}:${sent.memberId}:${sent.decidedAt.getTime()}`,
        memberId: sent.memberId,
        category: "tasks",
        kind: "form-sent-back",
        icon: "circle-alert",
        text: [
          { text: names.get(actor.memberId)?.name ?? "An officer", bold: true },
          { text: " sent back your " },
          { text: sent.title, bold: true },
          { text: `: "${input.note}"` },
        ],
        href: `/tasks/${sent.taskId}`,
        email: { subject: `${sent.title} sent back` },
      });
    }
    return sent;
  },
  audit: (_input, sent) => ({
    summary: "Sent back answers to a form",
    recordType: "task",
    recordId: sent.taskId,
    recordName: `${sent.title} for ${sent.memberName}`,
  }),
});

/** Takes an approval back, until the term ends: the task is no longer done. */
export const reopenSubmission = defineAction({
  name: "tasks.reopen-submission",
  input: submissionInput,
  permission: "approve-form-answers",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    const sent = await lockSubmission(tx, input);
    if (sent.state !== "approved" || (await taskToday(tx)) > sent.termEndsOn) {
      throw new Closed("Those answers");
    }
    await tx
      .update(taskSubmissions)
      .set({ state: "submitted", decidedByMemberId: null, decidedAt: null })
      .where(
        and(
          eq(taskSubmissions.taskId, sent.taskId),
          eq(taskSubmissions.memberId, sent.memberId),
        ),
      );
    await tx
      .delete(taskCompletions)
      .where(
        and(
          eq(taskCompletions.taskId, sent.taskId),
          eq(taskCompletions.memberId, sent.memberId),
        ),
      );
    if (sent.memberId !== actor.memberId) {
      const names = await loadMemberNames(tx, [actor.memberId]);
      await sendNotification(tx, {
        key: `form-reopened:${sent.taskId}:${sent.memberId}:${now().getTime()}`,
        memberId: sent.memberId,
        category: "tasks",
        kind: "form-reopened",
        icon: "rotate-ccw",
        text: [
          { text: names.get(actor.memberId)?.name ?? "An officer", bold: true },
          { text: " reopened your " },
          { text: sent.title, bold: true },
          { text: ". It's waiting for approval again." },
        ],
        href: `/tasks/${sent.taskId}`,
        email: { subject: `${sent.title} is waiting for approval again` },
      });
    }
    return sent;
  },
  audit: (_input, sent) => ({
    summary: "Reopened approved answers to a form",
    recordType: "task",
    recordId: sent.taskId,
    recordName: `${sent.title} for ${sent.memberName}`,
  }),
});

/**
 * Who's done for a form task as a CSV file, with a column of answers per
 * question. The task's named approver needs no "Download CSVs" for it.
 */
export const downloadSubmissions = defineAction({
  name: "tasks.download-submissions",
  input: downloadInput,
  // Depends on the task's approver; checked in `run`.
  permission: "any-member",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "approve-form-answers")) throw new Forbidden();
    const task = await getTask(tx, input.taskId);
    if (task?.how !== "form") throw new NotFound("That form");
    if (
      !can(access, "download-csvs") &&
      task.approverMemberId !== actor.memberId
    ) {
      throw new Forbidden();
    }
    const [{ questions }, submissions] = await allIn(tx, [
      async () => loadForm(tx, task.id),
      async () => listSubmissions(tx, access, task.id),
    ]);
    const sent = new Map<string, Submission>(
      submissions?.map((s) => [s.memberId, s]),
    );
    return whosDoneFile(tx, task, input.filter, {
      columns: questions.map((q) => q.label),
      cells: (memberId) =>
        questions.map((q) => {
          const answer = sent.get(memberId)?.answers[q.id] ?? [];
          return isFileAnswer(answer)
            ? answer.name
            : [answer].flat().join(", ");
        }),
    });
  },
  audit: (input, r) => ({
    summary: "Downloaded the answers to a form",
    recordType: "task",
    recordId: input.taskId,
    recordName: r.fileName,
  }),
});
