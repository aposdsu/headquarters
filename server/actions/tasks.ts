import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  members,
  storedFiles,
  taskAudiences,
  taskCompletions,
  taskFormSections,
  taskQuestions,
  taskSubmissions,
  tasks,
  terms,
} from "../db/schema.ts";
import {
  inTab,
  matchesSearch,
  STATE_WORD,
  WHO_TABS,
} from "../../lib/whos-done.ts";
import { UPLOAD_TYPES } from "../../lib/uploads.ts";
import { reachedMembers } from "../audience.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { isOn } from "../features/check.ts";
import { currentTerm } from "../requirements.ts";
import { holdMembership } from "../members/lock.ts";
import { loadMemberNames } from "../members/name.ts";
import { sendNotification } from "../notifications/send.ts";
import { can, loadAccess } from "../permissions/check.ts";
import {
  answerShape,
  askedQuestions,
  canBranch,
  cleanAnswer,
  fileAnswersOf,
  findLoops,
  hasOptions,
  isFileAnswer,
  MAX_FILE_NAME,
  MAX_OPTIONS,
  MAX_PARAGRAPH,
  MAX_QUESTIONS,
  MAX_SECTIONS,
  QUESTION_KINDS,
  storeOptions,
  SUBMIT,
  type Answers,
} from "../task-form-model.ts";
import {
  matchTaskButtons,
  notifyTaskAdded,
  settleTaskButtons,
} from "../task-notices.ts";
import { timeTaskReminders } from "../task-reminders.ts";
import {
  DELETE_UPLOADS,
  deleteTaskUploads,
  deleteUploads,
  deleteUploadsOf,
  TASK_SUBMISSION,
  readUploads,
  UPLOAD_DELETED,
  uploadsOf,
  usableUploads,
} from "../task-uploads.ts";
import { transitionsOn } from "../transitions.ts";
import {
  closesOn,
  getTask,
  isTaskFor,
  listSubmissions,
  loadAudience,
  loadForm,
  listManagedTasks,
  listOwnTasks,
  taskToday,
  whosDone,
  type Submission,
  type Task,
  type TaskAudience,
} from "../tasks.ts";
import {
  Closed,
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
} from "./define.ts";
import { requestTaskUpload } from "./files.ts";
import { allIn } from "../in-turn.ts";

// Tasks officers set for members, and members ticking them off. Only people
// with "Create tasks" make, change or delete them; a member ticks off their
// own, until the task closes. A transition's task belongs to its position, so
// it's changed only through the transition's own actions.

const FEATURE = "tasks" as const;

const ids = z.array(z.uuid()).max(500).default([]);

const audienceInput = z
  .object({
    accountTypeIds: ids,
    groupIds: ids,
    positionIds: ids,
    memberIds: ids,
  })
  .refine(
    (a) =>
      a.accountTypeIds.length +
        a.groupIds.length +
        a.positionIds.length +
        a.memberIds.length >
      0,
    { message: "Choose who it's for." },
  );

const taskFields = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the task a title.")
    .max(200, "Keep the title under 200 characters."),
  instructions: z
    .string()
    .trim()
    .max(5000, "Keep the instructions under 5,000 characters.")
    .default(""),
  termId: z.uuid(),
  dueOn: z.iso.date("Choose a due date."),
  // How it's done: members tick it off, or fill in a form someone approves.
  how: z.enum(["tick", "form"]).default("tick"),
  // The one person told of each form submission; only for "form".
  approverMemberId: z.uuid().nullable().optional(),
  audience: audienceInput,
});

type Fields = z.output<typeof taskFields>;

/** Refuses a term that doesn't exist, from a stale form. */
async function needTerm(tx: Database, termId: string) {
  const [term] = await tx
    .select({ id: terms.id })
    .from(terms)
    .where(eq(terms.id, termId));
  if (!term) throw new NotFound("That term");
}

/** Writes a task's audience, one row per choice, in place of what it had. */
async function saveAudience(tx: Database, taskId: string, a: TaskAudience) {
  // A member removed since the form loaded leaves the stale form refused.
  if (a.memberIds.length) {
    const found = await tx
      .select({ id: members.id })
      .from(members)
      .where(inArray(members.id, a.memberIds));
    if (found.length !== new Set(a.memberIds).size) {
      throw new NotFound("That member");
    }
  }
  await tx.delete(taskAudiences).where(eq(taskAudiences.taskId, taskId));
  const rows = [
    ...a.accountTypeIds.map((accountTypeId) => ({ taskId, accountTypeId })),
    ...a.groupIds.map((groupId) => ({ taskId, groupId })),
    ...a.positionIds.map((positionId) => ({ taskId, positionId })),
    ...[...new Set(a.memberIds)].map((memberId) => ({ taskId, memberId })),
  ];
  await tx.insert(taskAudiences).values(rows);
}

const columns = (input: Fields) => ({
  title: input.title,
  instructions: input.instructions,
  termId: input.termId,
  dueOn: input.dueOn,
  how: input.how,
  approverMemberId:
    input.how === "form" ? (input.approverMemberId ?? null) : null,
});

/**
 * Refuses a form task while the form builder is off for the officer (unless
 * it already was one), and an approver who can't approve form answers.
 */
async function checkHow(
  tx: Database,
  officerId: string,
  input: Fields,
  wasForm: boolean,
) {
  if (input.how !== "form") return;
  if (
    !wasForm &&
    !(await isOn(tx, "form-builder", await loadAccess(tx, officerId)))
  ) {
    throw new NotFound("That way of doing it");
  }
  if (!input.approverMemberId) return;
  const [person] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.id, input.approverMemberId));
  if (!person) throw new NotFound("That person");
  if (!can(await loadAccess(tx, person.id), "approve-form-answers")) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput(
      "approverMemberId",
      "Choose someone who can approve form answers.",
    );
  }
}

/** The dues task follows the term's dues, so it isn't edited or deleted by hand. */
async function refuseDuesTask(tx: Database, taskId: string) {
  const [task] = await tx
    .select({ how: tasks.how })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (task?.how === "dues") throw new Forbidden();
}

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

const WHOS_DONE_COLUMNS = [
  "Member",
  "Status",
  "Done on",
  "Member status",
] as const;

const downloadInput = z.object({
  taskId: z.uuid(),
  filter: z
    .object({
      tab: z.enum(WHO_TABS).default("all"),
      search: z
        .string()
        .max(200, "Use 200 characters or fewer in the search.")
        .optional(),
    })
    .default({ tab: "all" }),
});

/**
 * What Who's done shows for a tab and a search as a CSV file, named after the
 * task, the tab and today, with any more columns a caller adds per member.
 */
async function whosDoneFile(
  tx: Database,
  task: Task,
  { tab, search }: z.output<typeof downloadInput>["filter"],
  more?: { columns: string[]; cells: (memberId: string) => string[] },
) {
  const [rows, { timeZone }] = await allIn(tx, [
    async () => whosDone(tx, task),
    async () => getChapterSettings(tx),
  ]);
  const slug = task.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return {
    fileName: `${slug || "task"}-${tab}-${chapterToday(timeZone)}.csv`,
    csv: toCsv([
      [...WHOS_DONE_COLUMNS, ...(more?.columns ?? [])],
      ...rows
        .filter(
          (r) => inTab(tab, r.state) && matchesSearch(r.member.name, search),
        )
        .map((r) => [
          r.member.name,
          STATE_WORD[r.state],
          r.doneAt ? formatChapterTime(r.doneAt, timeZone, "yyyy-MM-dd") : "",
          r.status ?? "",
          ...(more?.cells(r.member.id) ?? []),
        ]),
    ]),
  };
}

/**
 * Who's done as a CSV file. Downloading also needs "Create tasks", like the
 * table, and every download is in the audit log (without what the file holds).
 */
export const downloadWhosDone = defineAction({
  name: "tasks.download",
  input: downloadInput,
  permission: "download-csvs",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    if (!can(await loadAccess(tx, actor.memberId), "create-tasks")) {
      throw new Forbidden();
    }
    const task = await getTask(tx, input.taskId);
    // A hand-over has no Who's done; its own page shows who ticked it.
    if (!task || task.how === "transition") throw new NotFound("That task");
    return whosDoneFile(tx, task, input.filter);
  },
  audit: (input, r) => ({
    summary: "Downloaded who's done for a task",
    recordType: "task",
    recordId: input.taskId,
    recordName: r.fileName,
  }),
});

/** How many members an audience covers in a term, for the form's "Covers 48 members". */
export const countAudience = defineRead({
  input: z.object({ termId: z.uuid(), audience: audienceInput }),
  permission: "create-tasks",
  feature: FEATURE,
  run: async ({ db, input }) =>
    (await reachedMembers(db, input.audience, input.termId)).length,
});

/** The signed-in member's tasks this term, by tab; empty with no current term. */
export const viewOwnTasks = defineRead({
  input: z.object({}),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor }) => {
    const term = await currentTerm(db);
    return term
      ? listOwnTasks(db, actor.memberId, {
          termId: term.id,
          transitions: await transitionsOn(db, actor.memberId),
        })
      : { todo: [], done: [], closed: [] };
  },
});

/**
 * A term's tasks for Manage requirements: for someone who creates tasks, the
 * ones they set and the term's dues task, and for someone who approves form
 * answers, every task done by a form.
 */
export const viewManagedTasks = defineRead({
  input: z.object({ termId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const access = await loadAccess(db, actor.memberId);
    const sets = can(access, "create-tasks");
    const forms =
      can(access, "approve-form-answers") &&
      (await isOn(db, "form-builder", access));
    if (!sets && !forms) throw new Forbidden();
    return listManagedTasks(db, input.termId, {
      setBy: sets ? actor.memberId : null,
      dues: sets && (await isOn(db, "dues", access)),
      forms,
    });
  },
});

/** Members whose answers were approved, who stay done when a task becomes a form. */
const approvedFor = (db: Database, taskId: string) =>
  db
    .select({
      memberId: taskSubmissions.memberId,
      decidedAt: taskSubmissions.decidedAt,
    })
    .from(taskSubmissions)
    .where(
      and(
        eq(taskSubmissions.taskId, taskId),
        eq(taskSubmissions.state, "approved"),
      ),
    );

/**
 * What saving a change to a task would do, for the form's confirmations: the
 * members who'd get it and those who'd lose it, by name, and how many members'
 * ticks go when it becomes a form.
 */
export const describeAudienceChange = defineRead({
  input: z.object({
    id: z.uuid(),
    termId: z.uuid(),
    audience: audienceInput,
    how: taskFields.shape.how.optional(),
  }),
  permission: "create-tasks",
  feature: FEATURE,
  run: async ({ db, input }) => {
    const [task] = await db
      .select({ termId: tasks.termId, how: tasks.how })
      .from(tasks)
      .where(eq(tasks.id, input.id));
    if (!task) throw new NotFound("That task");
    const [before, after] = await allIn(db, [
      async () =>
        loadAudience(db, input.id).then((a) =>
          reachedMembers(db, a, task.termId),
        ),
      async () => reachedMembers(db, input.audience, input.termId),
    ]);
    const gain = after.filter((id) => !before.includes(id));
    const lose = before.filter((id) => !after.includes(id));
    const names = await loadMemberNames(db, [...gain, ...lose]);
    const named = (ids: string[]) =>
      ids
        .flatMap((id) => names.get(id)?.name ?? [])
        .sort((a, b) => a.localeCompare(b));
    let ticks = 0;
    if (input.how === "form" && task.how !== "form") {
      const approved = await approvedFor(db, input.id);
      ticks = await db.$count(
        taskCompletions,
        and(
          eq(taskCompletions.taskId, input.id),
          notInArray(
            taskCompletions.memberId,
            approved.map((a) => a.memberId),
          ),
        ),
      );
    }
    return { gain: named(gain), lose: named(lose), ticks };
  },
});

// Forms: an officer builds a task's questions, and each member the task is for
// sends their answers once, then again as often as they like until the answers
// are approved or the task closes.

// Placeholder copy, not yet worded by the designer.
const TOO_LONG = "Keep it under 500 characters.";
// Placeholder copy, not yet worded by the designer.
const TOO_LONG_TITLE = "Keep the title under 200 characters.";
// Placeholder copy, not yet worded by the designer.
const UPLOAD_AGAIN = "HQ no longer has this file. Choose it again.";

const sectionInput = z.object({
  // Chosen by the editor, so questions and branches can name a new section.
  id: z.uuid(),
  title: z.string().trim().max(200, TOO_LONG_TITLE).default(""),
  description: z.string().trim().max(500, TOO_LONG).default(""),
  // Null submits the form after it.
  nextSectionId: z.uuid().nullable(),
});

const questionInput = z.object({
  // A question that already exists keeps its id, and so the answers to it.
  id: z.uuid().optional(),
  // Needed on a form with sections, and unused on one without.
  sectionId: z.uuid().nullable().optional(),
  kind: z.enum(QUESTION_KINDS),
  // Checked in `run`, where the question's number is known.
  label: z.string().trim().max(500, TOO_LONG),
  help: z.string().trim().max(500, TOO_LONG).default(""),
  required: z.boolean().default(false),
  options: z
    .array(
      z.object({
        label: z.string().trim().max(200, TOO_LONG),
        // The section picking it goes to, or the end of the form.
        goTo: z.union([z.uuid(), z.literal(SUBMIT)]).optional(),
      }),
    )
    .max(MAX_OPTIONS)
    .default([]),
});

type FormInput = {
  sections: z.output<typeof sectionInput>[];
  questions: z.output<typeof questionInput>[];
};

/** Refuses a question or a branch that names a section the form doesn't have. */
function checkSectionsNamed({ sections, questions }: FormInput) {
  if (!sections.length) return;
  const listed = new Set(sections.map((s) => s.id));
  const named = [
    ...sections.flatMap((s) => s.nextSectionId ?? []),
    ...questions.map((q) => q.sectionId ?? ""),
    ...questions.flatMap((q) =>
      canBranch(q.kind)
        ? q.options.flatMap((o) => (o.goTo && o.goTo !== SUBMIT ? o.goTo : []))
        : [],
    ),
  ];
  if (listed.size < sections.length || named.some((id) => !listed.has(id))) {
    throw new NotFound("That section");
  }
}

/** Writes a form's sections in order, keeping the ids of those already saved. */
async function saveSections(
  tx: Database,
  taskId: string,
  sections: FormInput["sections"],
) {
  if (!sections.length) return;
  // An id taken by another task's form never changes that form.
  const [taken] = await tx
    .select({ id: taskFormSections.id })
    .from(taskFormSections)
    .where(
      and(
        inArray(
          taskFormSections.id,
          sections.map((s) => s.id),
        ),
        ne(taskFormSections.taskId, taskId),
      ),
    );
  if (taken) throw new NotFound("That section");
  // Last first, so the later section each one names is already there.
  for (const [position, s] of [...sections.entries()].reverse()) {
    const row = {
      position,
      title: s.title || null,
      description: s.description || null,
      nextSectionId: s.nextSectionId,
    };
    await tx
      .insert(taskFormSections)
      .values({ id: s.id, taskId, ...row })
      .onConflictDoUpdate({ target: taskFormSections.id, set: row });
  }
}

/** The question rows' fields for what an officer sent. */
function questionColumns(
  q: z.output<typeof questionInput>,
  position: number,
  sectioned: boolean,
) {
  const branches = sectioned && canBranch(q.kind);
  const options = [
    ...new Map(
      q.options
        .filter((o) => o.label)
        .map((o) => [o.label, branches ? o : { label: o.label }]),
    ).values(),
  ];
  return {
    sectionId: sectioned ? (q.sectionId ?? null) : null,
    position,
    kind: q.kind,
    label: q.label,
    required: q.required,
    options: storeOptions(q.help, hasOptions(q.kind) ? options : []),
  };
}

const formInput = z.object({
  taskId: z.uuid(),
  sections: z.array(sectionInput).max(MAX_SECTIONS).default([]),
  questions: z.array(questionInput).max(MAX_QUESTIONS),
});

/** The task whose form this is, refusing one that isn't done by a form. */
async function formTask(db: Database, id: string, lock = false) {
  const found = db
    .select({ id: tasks.id, title: tasks.title, how: tasks.how })
    .from(tasks)
    .where(eq(tasks.id, id));
  const [task] = await (lock ? found.for("no key update") : found);
  if (task?.how !== "form") throw new NotFound("That form");
  return task;
}

/**
 * The saved questions a new version of the form takes answers from: those it
 * leaves out, and those whose kind now wants a different shape of answer (text
 * becoming checkboxes or a date).
 */
function questionsLosingAnswers(
  saved: (typeof taskQuestions.$inferSelect)[],
  questions: FormInput["questions"],
) {
  const kinds = new Map(questions.map((q) => [q.id, q.kind]));
  return saved
    .filter((q) => {
      const kind = kinds.get(q.id);
      return !kind || answerShape(kind) !== answerShape(q.kind);
    })
    .map((q) => ({
      ...q,
      change: kinds.has(q.id) ? ("type" as const) : ("removed" as const),
    }));
}

/**
 * What saving a changed form would remove, for the editor's confirmation: each
 * question members have answered that would lose those answers, as saved now.
 */
export const describeFormChange = defineRead({
  input: formInput,
  permission: "create-tasks",
  feature: "form-builder",
  run: async ({ db, input }) => {
    const task = await formTask(db, input.taskId);
    const [saved, submissions] = await allIn(db, [
      async () =>
        db
          .select()
          .from(taskQuestions)
          .where(eq(taskQuestions.taskId, task.id))
          .orderBy(taskQuestions.position),
      async () =>
        db
          .select({ answers: taskSubmissions.answers })
          .from(taskSubmissions)
          .where(eq(taskSubmissions.taskId, task.id)),
    ]);
    const sent = submissions.map((s) => s.answers as Answers);
    const uploads = await readUploads(db, sent);
    const removed = questionsLosingAnswers(saved, input.questions)
      .map(({ id, label, change }) => {
        const answers = sent.flatMap((all) => (id in all ? [all[id]!] : []));
        return {
          id,
          label,
          change,
          answers: answers.length,
          files: answers.filter(
            (a) => isFileAnswer(a) && uploads.get(a.fileId)?.deletedAt === null,
          ).length,
        };
      })
      .filter((q) => q.answers > 0);
    return { removed };
  },
});

export const saveForm = defineAction({
  name: "tasks.save-form",
  input: formInput.extend({
    // The questions the officer was asked about, whose answers may go.
    removesAnswers: z.array(z.uuid()).max(MAX_QUESTIONS).default([]),
    // Left as it is when it isn't sent.
    deleteUploads: z.enum(DELETE_UPLOADS).optional(),
  }),
  permission: "create-tasks",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    // Waits for answers being sent, and makes new ones wait, so none is stored
    // against the form as it was.
    const task = await formTask(tx, input.taskId, true);

    checkSectionsNamed(input);

    // Every refusal at once, so the editor can show them all.
    const problems: Record<string, string[]> = {};
    input.questions.forEach((q, i) => {
      if (!q.label) {
        problems[`questions.${i}.label`] = [`Give question ${i + 1} a title.`];
      }
      if (hasOptions(q.kind) && !q.options.some((o) => o.label)) {
        problems[`questions.${i}.options`] = [
          `Add at least one option to question ${i + 1}.`,
        ];
      }
    });
    const loops = findLoops(
      input.sections,
      input.questions.map((q) => ({ ...q, sectionId: q.sectionId ?? null })),
    );
    for (const { section, question, message } of loops) {
      const field =
        question === undefined
          ? `sections.${section}.nextSectionId`
          : `questions.${question}.goTo`;
      problems[field] = [...(problems[field] ?? []), message];
    }
    const [first] = Object.entries(problems);
    if (first) throw new InvalidInput(first[0], first[1][0], problems);

    const saved = await tx
      .select()
      .from(taskQuestions)
      .where(eq(taskQuestions.taskId, task.id));
    // Answers go with a question that's removed or reshaped, and so do the files
    // that answered it. Locked, so an approval meanwhile doesn't delete the same
    // files.
    const losing = new Set(
      questionsLosingAnswers(saved, input.questions).map((q) => q.id),
    );
    const submissions = losing.size
      ? (
          await tx
            .select({
              memberId: taskSubmissions.memberId,
              answers: taskSubmissions.answers,
            })
            .from(taskSubmissions)
            .where(eq(taskSubmissions.taskId, task.id))
            .for("update")
        ).filter((s) =>
          Object.keys(s.answers as Answers).some((id) => losing.has(id)),
        )
      : [];
    const unasked = [...losing].filter(
      (id) => !input.removesAnswers.includes(id),
    );
    if (
      submissions.some((s) =>
        unasked.some((id) => id in (s.answers as Answers)),
      )
    ) {
      // The editor asks when it's refused this way, so nobody reads the message.
      throw new InvalidInput(
        "removesAnswers",
        "Members have answered a question this removes or changes.",
      );
    }

    const had = new Map(saved.map((q) => [q.id, q]));
    const used = new Set<string>();
    const rows = input.questions.map((q, position) => {
      const id = q.id && had.has(q.id) && !used.has(q.id) ? q.id : randomUUID();
      used.add(id);
      return {
        id,
        taskId: task.id,
        ...questionColumns(q, position, input.sections.length > 0),
      };
    });

    if (input.deleteUploads) {
      await tx
        .update(tasks)
        .set({ deleteUploads: input.deleteUploads })
        .where(eq(tasks.id, task.id));
    }

    await saveSections(tx, task.id, input.sections);

    const removed = saved.filter((q) => !used.has(q.id)).map((q) => q.id);
    if (removed.length) {
      await tx.delete(taskQuestions).where(inArray(taskQuestions.id, removed));
    }
    for (const row of rows) {
      await tx
        .insert(taskQuestions)
        .values(row)
        .onConflictDoUpdate({
          target: taskQuestions.id,
          set: {
            sectionId: row.sectionId,
            position: row.position,
            kind: row.kind,
            label: row.label,
            required: row.required,
            options: row.options,
          },
        });
    }

    // Only once the questions have moved: a section takes those left in it.
    await tx.delete(taskFormSections).where(
      and(
        eq(taskFormSections.taskId, task.id),
        notInArray(
          taskFormSections.id,
          input.sections.map((s) => s.id),
        ),
      ),
    );

    for (const s of submissions) {
      const answers = s.answers as Answers;
      const kept = Object.fromEntries(
        Object.entries(answers).filter(([id]) => !losing.has(id)),
      );
      await tx
        .update(taskSubmissions)
        .set({ answers: kept })
        .where(
          and(
            eq(taskSubmissions.taskId, task.id),
            eq(taskSubmissions.memberId, s.memberId),
          ),
        );
      const still = new Set(fileAnswersOf(kept).map((f) => f.fileId));
      await deleteUploads(
        tx,
        fileAnswersOf(answers)
          .map((f) => f.fileId)
          .filter((id) => !still.has(id)),
        actor.memberId,
        UPLOAD_DELETED.unused,
      );
    }
    return { id: task.id, title: task.title };
  },
  audit: (_input, task) => ({
    summary: "Changed a task's form",
    recordType: "task",
    recordId: task.id,
    recordName: task.title,
  }),
});

/** The form task a member is filling in, refusing one it isn't for or that has closed. */
async function forAnswering(tx: Database, taskId: string, memberId: string) {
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
const lockAnswers = (tx: Database, uploads: string) =>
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
      // Placeholder copy, not yet worded by the designer.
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
