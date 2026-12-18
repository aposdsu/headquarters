import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import {
  members,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "../db/schema.ts";
import {
  inTab,
  matchesSearch,
  STATE_WORD,
  WHO_TABS,
} from "../../lib/whos-done.ts";
import { reachedMembers } from "../audience.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { currentTerm } from "../requirements.ts";
import { loadMemberNames } from "../members/name.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { notifyTaskAdded } from "../task-notices.ts";
import {
  closesOn,
  getTask,
  isTaskFor,
  loadAudience,
  listManagedTasks,
  listOwnTasks,
  taskToday,
  whosDone,
  type TaskAudience,
} from "../tasks.ts";
import {
  Closed,
  defineAction,
  defineRead,
  Forbidden,
  NotFound,
} from "./define.ts";

// Tasks officers set for members, and members ticking them off. Only people
// with "Create tasks" make, change or delete them; a member ticks off their
// own, until the task closes.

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
  // How it's done. Members ticking it off is the only way for now.
  how: z.literal("tick").default("tick"),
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
});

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
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, id));
    if (existing) return { id, title: input.title, created: false };
    await needTerm(tx, input.termId);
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
  run: async ({ tx, input }) => {
    await needTerm(tx, input.termId);
    await refuseDuesTask(tx, input.id);
    const [before] = await tx
      .select({ termId: tasks.termId })
      .from(tasks)
      .where(eq(tasks.id, input.id));
    if (!before) throw new NotFound("That task");
    const reachedBefore = new Set(
      await reachedMembers(tx, await loadAudience(tx, input.id), before.termId),
    );
    const [task] = await tx
      .update(tasks)
      .set(columns(input))
      .where(eq(tasks.id, input.id))
      .returning({
        id: tasks.id,
        title: tasks.title,
        dueOn: tasks.dueOn,
        how: tasks.how,
      });
    if (!task) throw new NotFound("That task");
    await saveAudience(tx, task.id, input.audience);
    // Only the members the change adds are told; the rest were told before.
    await notifyTaskAdded(
      tx,
      task,
      (await reachedMembers(tx, input.audience, input.termId)).filter(
        (id) => !reachedBefore.has(id),
      ),
    );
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
  run: async ({ tx, input }) => {
    await refuseDuesTask(tx, input.id);
    // Its audience and who did it go with it.
    const [task] = await tx
      .delete(tasks)
      .where(eq(tasks.id, input.id))
      .returning({ id: tasks.id, title: tasks.title });
    if (!task) throw new NotFound("That task");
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
    .where(eq(tasks.id, taskId));
  if (!task) throw new NotFound("That task");
  // A dues task ticks itself off; nobody ticks or unticks it.
  if (task.how === "dues") throw new Forbidden();
  if (!(await isTaskFor(tx, task.id, memberId))) throw new Forbidden();
  if ((await taskToday(tx)) > closesOn(task.dueOn, task.endsOn)) {
    throw new Closed("That task");
  }
  return task;
}

export const markTaskDone = defineAction({
  name: "tasks.mark-done",
  input: z.object({ id: z.uuid() }),
  // A member the task is for; checked against the task in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const task = await forTicking(tx, input.id, actor.memberId);
    const added = await tx
      .insert(taskCompletions)
      .values({ taskId: task.id, memberId: actor.memberId })
      .onConflictDoNothing()
      .returning({ taskId: taskCompletions.taskId });
    return { id: task.id, title: task.title, changed: added.length > 0 };
  },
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

/**
 * Who's done as a CSV file: what the table shows for a tab and a search,
 * named after the task, the tab and today. Downloading also needs "Create
 * tasks", like the table, and every download is in the audit log (without
 * what the file holds).
 */
export const downloadWhosDone = defineAction({
  name: "tasks.download",
  input: z.object({
    taskId: z.uuid(),
    filter: z
      .object({
        tab: z.enum(WHO_TABS).default("all"),
        search: z.string().max(200).optional(),
      })
      .default({ tab: "all" }),
  }),
  permission: "download-csvs",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    if (!can(await loadAccess(tx, actor.memberId), "create-tasks")) {
      throw new Forbidden();
    }
    const task = await getTask(tx, input.taskId);
    if (!task) throw new NotFound("That task");
    const { tab, search } = input.filter;
    const [rows, { timeZone }] = await Promise.all([
      whosDone(tx, task),
      getChapterSettings(tx),
    ]);
    const slug = task.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return {
      fileName: `${slug || "task"}-${tab}-${chapterToday(timeZone)}.csv`,
      csv: toCsv([
        WHOS_DONE_COLUMNS,
        ...rows
          .filter(
            (r) => inTab(tab, r.state) && matchesSearch(r.member.name, search),
          )
          .map((r) => [
            r.member.name,
            STATE_WORD[r.state],
            r.doneAt ? formatChapterTime(r.doneAt, timeZone, "yyyy-MM-dd") : "",
            r.status ?? "",
          ]),
      ]),
    };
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
      ? listOwnTasks(db, actor.memberId, { termId: term.id })
      : { todo: [], done: [], closed: [] };
  },
});

/** The tasks the signed-in officer set in a term, for Manage requirements. */
export const viewManagedTasks = defineRead({
  input: z.object({ termId: z.uuid() }),
  permission: "create-tasks",
  feature: FEATURE,
  run: async ({ db, actor, input }) =>
    listManagedTasks(db, actor.memberId, input.termId),
});

/**
 * What saving a new audience for a task would change: the members who'd get
 * it and those who'd lose it, by name, for the form's confirmation.
 */
export const describeAudienceChange = defineRead({
  input: z.object({
    id: z.uuid(),
    termId: z.uuid(),
    audience: audienceInput,
  }),
  permission: "create-tasks",
  feature: FEATURE,
  run: async ({ db, input }) => {
    const [task] = await db
      .select({ termId: tasks.termId })
      .from(tasks)
      .where(eq(tasks.id, input.id));
    if (!task) throw new NotFound("That task");
    const [before, after] = await Promise.all([
      loadAudience(db, input.id).then((a) =>
        reachedMembers(db, a, task.termId),
      ),
      reachedMembers(db, input.audience, input.termId),
    ]);
    const gain = after.filter((id) => !before.includes(id));
    const lose = before.filter((id) => !after.includes(id));
    const names = await loadMemberNames(db, [...gain, ...lose]);
    const named = (ids: string[]) =>
      ids
        .flatMap((id) => names.get(id)?.name ?? [])
        .sort((a, b) => a.localeCompare(b));
    return { gain: named(gain), lose: named(lose) };
  },
});
