import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  notInArray,
  sql,
  type SQL,
} from "drizzle-orm";
import { recordAudit } from "./audit-record.ts";
import type { Database } from "./db/index.ts";
import { storedFiles, tasks, terms } from "./db/schema.ts";
import {
  removeStoredFile,
  removeStoredFileAfterCommit,
} from "./storage/files.ts";
import { fileAnswersOf, type Answers } from "./task-form-model.ts";
import { closesOn, taskToday } from "./tasks.ts";
import { allIn } from "./in-turn.ts";

// The files members send with a task's form: private to the member and the
// people who approve answers, and kept only as long as the task needs them.
// The answer keeps the file's name after the file is gone.

/** After approval, or only once the task closes. */
export const DELETE_UPLOADS = ["after-approval", "when-task-closes"] as const;
export type DeleteUploads = (typeof DELETE_UPLOADS)[number];

const KIND = "task-upload";
export const TASK_SUBMISSION = "task-submission";

/** What a member's uploads to a task belong to. */
export const uploadsOf = (taskId: string, memberId: string) =>
  `${taskId}:${memberId}`;

const live = and(
  eq(storedFiles.kind, KIND),
  eq(storedFiles.belongsToType, TASK_SUBMISSION),
  isNull(storedFiles.deletedAt),
);

/** Why a task's upload was deleted, kept on its record. */
export const UPLOAD_DELETED = {
  approved: "Deleted after approval",
  closed: "Deleted when the task closed",
  unused: "No longer in the member's answers",
  taskGone: "Its task was deleted",
  accountGone: "Account deleted",
} as const;

/** Deletes the uploads that match, and answers how many went. */
async function deleteWhere(
  tx: Database,
  where: SQL | undefined,
  by: string | null,
  reason: string,
): Promise<number> {
  const files = await tx
    .select()
    .from(storedFiles)
    .where(and(live, where))
    .for("update");
  for (const file of files) {
    await removeStoredFileAfterCommit(tx, file, by, reason);
  }
  return files.length;
}

/** Deletes one member's finished uploads to a task, except any named to keep. */
export function deleteUploadsOf(
  tx: Database,
  owner: { taskId: string; memberId: string },
  by: string,
  reason: string,
  keep: string[] = [],
): Promise<number> {
  return deleteWhere(
    tx,
    and(
      eq(storedFiles.belongsToId, uploadsOf(owner.taskId, owner.memberId)),
      // One still uploading isn't an answer yet; the daily work has it.
      isNotNull(storedFiles.confirmedAt),
      keep.length ? notInArray(storedFiles.id, keep) : undefined,
    ),
    by,
    reason,
  );
}

/** Deletes these uploads, such as the answers to a question that's gone. */
export async function deleteUploads(
  tx: Database,
  fileIds: string[],
  by: string,
  reason: string,
): Promise<void> {
  if (!fileIds.length) return;
  await deleteWhere(tx, inArray(storedFiles.id, fileIds), by, reason);
}

/** Deletes everything uploaded to a task that is itself being deleted. */
export async function deleteTaskUploads(
  tx: Database,
  taskId: string,
  by: string,
): Promise<void> {
  await deleteWhere(
    tx,
    like(storedFiles.belongsToId, `${taskId}:%`),
    by,
    UPLOAD_DELETED.taskGone,
  );
}

/** Deletes everything a member uploaded to any task, one still uploading too. */
export async function deleteUploadsBy(
  tx: Database,
  memberId: string,
  by: string | null,
): Promise<void> {
  await deleteWhere(
    tx,
    like(storedFiles.belongsToId, `%:${memberId}`),
    by,
    UPLOAD_DELETED.accountGone,
  );
}

/** Which of these a member may send as answers: their own finished uploads to the task. */
export async function usableUploads(
  tx: Database,
  owner: { taskId: string; memberId: string },
  fileIds: string[],
): Promise<Set<string>> {
  if (!fileIds.length) return new Set();
  const rows = await tx
    .select({ id: storedFiles.id })
    .from(storedFiles)
    .where(
      and(
        live,
        inArray(storedFiles.id, fileIds),
        eq(storedFiles.belongsToId, uploadsOf(owner.taskId, owner.memberId)),
        eq(storedFiles.uploadedBy, owner.memberId),
        isNotNull(storedFiles.confirmedAt),
      ),
    )
    // Held, so the daily clean-up can't delete them while the answers save.
    .for("share");
  return new Set(rows.map((r) => r.id));
}

/** Everything a member uploaded to a task that HQ has since deleted, sent or not. */
export async function deletedUploads(
  db: Database,
  owner: { taskId: string; memberId: string },
): Promise<string[]> {
  const rows = await db
    .select({ id: storedFiles.id })
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.kind, KIND),
        eq(storedFiles.belongsToType, TASK_SUBMISSION),
        eq(storedFiles.belongsToId, uploadsOf(owner.taskId, owner.memberId)),
        isNotNull(storedFiles.deletedAt),
      ),
    );
  return rows.map((r) => r.id);
}

/** What HQ knows of a file named in the answers. */
export type UploadInfo = {
  contentType: string;
  size: number;
  deletedAt: Date | null;
  deleteReason: string | null;
};

export async function readUploads(
  db: Database,
  answers: Answers[],
): Promise<Map<string, UploadInfo>> {
  const ids = [...new Set(answers.flatMap(fileAnswersOf).map((f) => f.fileId))];
  if (!ids.length) return new Map();
  const rows = await db
    .select({
      id: storedFiles.id,
      contentType: storedFiles.contentType,
      size: storedFiles.size,
      deletedAt: storedFiles.deletedAt,
      deleteReason: storedFiles.deleteReason,
    })
    .from(storedFiles)
    .where(inArray(storedFiles.id, ids));
  return new Map(rows.map(({ id, ...info }) => [id, info]));
}

/**
 * Part of the daily sweep: deletes every upload left on a task that has
 * closed, whatever the task's own setting, and on a task that no longer
 * exists, each with an audit entry saying HQ did it.
 */
export async function sweepTaskUploads(
  db: Database,
): Promise<{ deleted: number }> {
  const [files, today] = await allIn(db, [
    async () => db.select().from(storedFiles).where(live),
    async () => taskToday(db),
  ]);
  if (!files.length) return { deleted: 0 };
  const taskIdOf = (belongsToId: string) => belongsToId.split(":")[0]!;
  const rows = await db
    .select({ id: tasks.id, dueOn: tasks.dueOn, termEndsOn: terms.endsOn })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .where(
      // As text, so one odd id can't fail the query for every other file.
      inArray(sql`${tasks.id}::text`, [
        ...new Set(files.map((f) => taskIdOf(f.belongsToId))),
      ]),
    );
  const closes = new Map(
    rows.map((t) => [t.id, closesOn(t.dueOn, t.termEndsOn)]),
  );
  let deleted = 0;
  for (const { id, belongsToId } of files) {
    const closed = closes.get(taskIdOf(belongsToId));
    if (closed && today <= closed) continue;
    // One transaction each, so one failure leaves the rest deleted.
    await db.transaction(async (tx) => {
      const [file] = await tx
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.id, id), isNull(storedFiles.deletedAt)))
        .for("update");
      if (!file) return;
      await removeStoredFile(
        tx,
        file,
        null,
        closed ? UPLOAD_DELETED.closed : UPLOAD_DELETED.taskGone,
      );
      await recordAudit(tx, "hq", {
        action: "files.delete",
        summary: closed
          ? "Deleted an upload when its task closed"
          : "Deleted an upload whose task is gone",
        recordType: "stored_file",
        recordId: file.id,
        recordName: file.kind,
      });
      deleted += 1;
    });
  }
  return { deleted };
}
