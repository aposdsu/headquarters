import { addDays, format, parseISO } from "date-fns";
import { and, asc, count, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { audienceReader, reachedMembers, rowsReaching } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { loadAccounts, loadUsualDues } from "./dues.ts";
import { listEventTasks, type EventTask } from "./event-tasks.ts";
import {
  accountTypes,
  groups,
  memberAccountTypes,
  positionHolders,
  positions,
  taskAudiences,
  taskCompletions,
  taskQuestions,
  taskSubmissions,
  tasks,
  terms,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { loadMemberNames, type MemberName } from "./members/name.ts";
import type { WhoState } from "../lib/whos-done.ts";
import { can, type Access } from "./permissions/check.ts";
import {
  readOptions,
  type Answers,
  type FormQuestion,
  type QuestionKind,
} from "./task-form-model.ts";

// Tasks: what officers ask members to do in a term. Who a task is for and
// whether it has closed are worked out when it's read, never stored, so a
// member who joins a group later gets the task and a task closes on its own
// day with no job running.

/** Who a task is for, as chosen on its form. */
export type TaskAudience = {
  accountTypeIds: string[];
  groupIds: string[];
  positionIds: string[];
  memberIds: string[];
};

/** A task closes on the later of its due date and its term's last day. */
export function closesOn(dueOn: string, termEndsOn: string): string {
  return dueOn > termEndsOn ? dueOn : termEndsOn;
}

/** Due soon is 7 days or fewer before the due date. */
const DUE_SOON_DAYS = 7;

export type TaskState = "open" | "due-soon" | "overdue" | "done" | "closed";

/** Where one member's task stands today. */
export function taskState(
  task: { dueOn: string; closesOn: string },
  doneAt: Date | null,
  today: string,
): TaskState {
  if (doneAt) return "done";
  if (today > task.closesOn) return "closed";
  if (today > task.dueOn) return "overdue";
  const soon = format(addDays(parseISO(today), DUE_SOON_DAYS), "yyyy-MM-dd");
  return task.dueOn <= soon ? "due-soon" : "open";
}

/** The chapter's today, "yyyy-mm-dd". */
export async function taskToday(db: Database): Promise<string> {
  return chapterToday((await getChapterSettings(db)).timeZone);
}

/** Tasks' chosen audiences, read back from their rows in one query. */
async function loadAudiences(
  db: Database,
  taskIds: string[],
): Promise<Map<string, TaskAudience>> {
  const found = new Map<string, TaskAudience>(
    taskIds.map((id) => [
      id,
      { accountTypeIds: [], groupIds: [], positionIds: [], memberIds: [] },
    ]),
  );
  if (taskIds.length === 0) return found;
  const rows = await db
    .select()
    .from(taskAudiences)
    .where(inArray(taskAudiences.taskId, taskIds));
  for (const r of rows) {
    const a = found.get(r.taskId)!;
    if (r.accountTypeId) a.accountTypeIds.push(r.accountTypeId);
    if (r.groupId) a.groupIds.push(r.groupId);
    if (r.positionId) a.positionIds.push(r.positionId);
    if (r.memberId) a.memberIds.push(r.memberId);
  }
  return found;
}

/** A task's chosen audience, read back from its rows. */
export async function loadAudience(
  db: Database,
  taskId: string,
): Promise<TaskAudience> {
  return (await loadAudiences(db, [taskId])).get(taskId)!;
}

/** The member ids a task is for, as of now. */
export async function taskAudience(
  db: Database,
  taskId: string,
): Promise<string[]> {
  const [task] = await db
    .select({ termId: tasks.termId })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (!task) return [];
  return reachedMembers(db, await loadAudience(db, taskId), task.termId);
}

/** The day a task closes, "yyyy-mm-dd". */
export async function taskClosesOn(
  db: Database,
  taskId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ dueOn: tasks.dueOn, endsOn: terms.endsOn })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .where(eq(tasks.id, taskId));
  return row ? closesOn(row.dueOn, row.endsOn) : null;
}

/** True when the task reaches this member in its term. */
export async function isTaskFor(
  db: Database,
  taskId: string,
  memberId: string,
): Promise<boolean> {
  return (await taskAudience(db, taskId)).includes(memberId);
}

/**
 * How a task is done: "dues" tasks tick themselves off, and a "transition"
 * is a position's transition, done through its own steps.
 */
export type TaskHow = (typeof tasks.$inferSelect)["how"];

export type OwnTask = {
  id: string;
  title: string;
  how: TaskHow;
  dueOn: string;
  closesOn: string;
  doneAt: Date | null;
  state: TaskState;
  /** Set on a task HQ adds for an event, which has no task of its own. */
  event?: Pick<EventTask, "what" | "href" | "doneBy" | "thenApproved">;
};

/**
 * A member's tasks in a term, in the Tasks section's three tabs. To do puts
 * overdue first, then soonest due; Done and Closed are newest first. A task
 * the member did stays in Done after it closes. Transitions' tasks are left
 * out unless `transitions` is set.
 */
export async function listOwnTasks(
  db: Database,
  memberId: string,
  where: { termId: string; transitions?: boolean },
): Promise<{ todo: OwnTask[]; done: OwnTask[]; closed: OwnTask[] }> {
  const [reach, today] = await Promise.all([
    rowsReaching(db, memberId, where.termId, taskAudiences),
    taskToday(db),
  ]);
  const rows = await db
    .selectDistinct({
      id: tasks.id,
      title: tasks.title,
      how: tasks.how,
      dueOn: tasks.dueOn,
      endsOn: terms.endsOn,
      doneAt: taskCompletions.doneAt,
    })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .innerJoin(taskAudiences, eq(taskAudiences.taskId, tasks.id))
    .leftJoin(
      taskCompletions,
      and(
        eq(taskCompletions.taskId, tasks.id),
        eq(taskCompletions.memberId, memberId),
      ),
    )
    .where(
      and(
        eq(tasks.termId, where.termId),
        reach,
        where.transitions ? undefined : ne(tasks.how, "transition"),
      ),
    );
  const own: OwnTask[] = rows.map((r) => {
    const closes = closesOn(r.dueOn, r.endsOn);
    return {
      id: r.id,
      title: r.title,
      how: r.how,
      dueOn: r.dueOn,
      closesOn: closes,
      doneAt: r.doneAt,
      state: taskState({ dueOn: r.dueOn, closesOn: closes }, r.doneAt, today),
    };
  });
  for (const t of await listEventTasks(db, memberId, where.termId)) {
    own.push({
      id: t.id,
      title: t.title,
      // Never ticked by hand, and never due soon, overdue or closed.
      how: "tick",
      dueOn: t.day,
      closesOn: t.day,
      doneAt: t.doneAt,
      state: t.doneAt ? "done" : "open",
      event: {
        what: t.what,
        href: t.href,
        doneBy: t.doneBy,
        thenApproved: t.thenApproved,
      },
    });
  }
  const byDue = (a: OwnTask, b: OwnTask) =>
    a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title);
  const overdueFirst = (a: OwnTask, b: OwnTask) =>
    Number(b.state === "overdue") - Number(a.state === "overdue") ||
    byDue(a, b);
  return {
    todo: own
      .filter((t) => t.state !== "done" && t.state !== "closed")
      .sort(overdueFirst),
    done: own
      .filter((t) => t.state === "done")
      .sort((a, b) => b.doneAt!.getTime() - a.doneAt!.getTime()),
    closed: own
      .filter((t) => t.state === "closed")
      .sort((a, b) => b.closesOn.localeCompare(a.closesOn) || byDue(a, b)),
  };
}

export type Task = {
  id: string;
  title: string;
  instructions: string;
  how: TaskHow;
  termId: string;
  termName: string;
  dueOn: string;
  closesOn: string;
  createdByMemberId: string | null;
  /** Who is told of each submission to a form task. */
  approverMemberId: string | null;
};

/** One task, or null when there's none with this id. */
export async function getTask(db: Database, id: string): Promise<Task | null> {
  const [row] = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      instructions: tasks.instructions,
      how: tasks.how,
      termId: tasks.termId,
      termName: terms.name,
      dueOn: tasks.dueOn,
      endsOn: terms.endsOn,
      createdByMemberId: tasks.createdByMemberId,
      approverMemberId: tasks.approverMemberId,
    })
    .from(tasks)
    .innerJoin(terms, eq(terms.id, tasks.termId))
    .where(eq(tasks.id, id));
  if (!row) return null;
  const { endsOn, ...task } = row;
  return { ...task, closesOn: closesOn(row.dueOn, endsOn) };
}

/** When this member marked the task done, or null. */
export async function doneAt(
  db: Database,
  taskId: string,
  memberId: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ doneAt: taskCompletions.doneAt })
    .from(taskCompletions)
    .where(
      and(
        eq(taskCompletions.taskId, taskId),
        eq(taskCompletions.memberId, memberId),
      ),
    );
  return row?.doneAt ?? null;
}

/**
 * Who a task is from: "Priya Raman, VP Membership", with the first position
 * they held in its term; their name alone when they held none.
 */
export async function taskFrom(
  db: Database,
  task: Task,
): Promise<string | null> {
  if (!task.createdByMemberId) return null;
  const [names, [held]] = await Promise.all([
    loadMemberNames(db, [task.createdByMemberId]),
    db
      .select({ name: positions.name })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .where(
        and(
          eq(positionHolders.memberId, task.createdByMemberId),
          eq(positionHolders.termId, task.termId),
          isNull(positions.deletedAt),
        ),
      )
      .orderBy(asc(positions.name))
      .limit(1),
  ]);
  const name = names.get(task.createdByMemberId)?.name;
  if (!name) return null;
  return held ? `${name}, ${held.name}` : name;
}

/**
 * Words for audiences, "Actives, PNMs": the account types' plural names,
 * then the groups, positions and members chosen, with every name read once.
 */
async function audienceNamer(
  db: Database,
  list: TaskAudience[],
): Promise<(audience: TaskAudience) => string> {
  const all = (k: keyof TaskAudience) => [
    ...new Set(list.flatMap((a) => a[k])),
  ];
  const [typeIds, groupIds, positionIds, memberIds] = [
    all("accountTypeIds"),
    all("groupIds"),
    all("positionIds"),
    all("memberIds"),
  ];
  const [types, chosenGroups, chosenPositions, names] = await Promise.all([
    typeIds.length
      ? db
          .select({
            id: accountTypes.id,
            name: accountTypes.name,
            plural: accountTypes.pluralName,
          })
          .from(accountTypes)
          .where(inArray(accountTypes.id, typeIds))
          .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name))
      : [],
    groupIds.length
      ? db
          .select({ id: groups.id, name: groups.name })
          .from(groups)
          .where(inArray(groups.id, groupIds))
          .orderBy(asc(groups.name))
      : [],
    positionIds.length
      ? db
          .select({ id: positions.id, name: positions.name })
          .from(positions)
          .where(inArray(positions.id, positionIds))
          .orderBy(asc(positions.name))
      : [],
    loadMemberNames(db, memberIds),
  ]);
  return (a) =>
    [
      ...types
        .filter((t) => a.accountTypeIds.includes(t.id))
        .map((t) => t.plural || t.name),
      ...chosenGroups
        .filter((g) => a.groupIds.includes(g.id))
        .map((g) => g.name),
      ...chosenPositions
        .filter((p) => a.positionIds.includes(p.id))
        .map((p) => p.name),
      ...a.memberIds.flatMap((id) => names.get(id)?.name ?? []),
    ].join(", ");
}

/** "Actives, PNMs", for an officer's line about a task. */
export async function audienceWords(
  db: Database,
  audience: TaskAudience,
): Promise<string> {
  return (await audienceNamer(db, [audience]))(audience);
}

export type ManagedTask = {
  id: string;
  title: string;
  /** The dues task, which HQ ticks off by itself. */
  auto: boolean;
  dueOn: string;
  closesOn: string;
  audience: string;
  done: number;
  total: number;
  overdue: boolean;
};

/**
 * The tasks someone set in a term, and the term's dues task, which nobody
 * sets, for Manage requirements: overdue first, then by due date, each with
 * how many of the members it's for have done it.
 */
export async function listManagedTasks(
  db: Database,
  access: Access,
  termId: string,
): Promise<ManagedTask[]> {
  const { memberId } = access;
  const duesOn = await isOn(db, "dues", access);
  const [rows, today] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        how: tasks.how,
        dueOn: tasks.dueOn,
        endsOn: terms.endsOn,
      })
      .from(tasks)
      .innerJoin(terms, eq(terms.id, tasks.termId))
      .where(
        and(
          eq(tasks.termId, termId),
          or(
            eq(tasks.createdByMemberId, memberId),
            duesOn ? eq(tasks.how, "dues") : undefined,
          ),
        ),
      ),
    taskToday(db),
  ]);
  // A few queries for the whole list, however many tasks it has.
  const ids = rows.map((r) => r.id);
  const [byTask, cover, done] = await Promise.all([
    loadAudiences(db, ids),
    audienceReader(db, termId),
    ids.length
      ? db
          .select({
            taskId: taskCompletions.taskId,
            memberId: taskCompletions.memberId,
          })
          .from(taskCompletions)
          .where(inArray(taskCompletions.taskId, ids))
      : [],
  ]);
  const words = await audienceNamer(db, [...byTask.values()]);
  const listed = rows.map((r): ManagedTask => {
    const audience = byTask.get(r.id)!;
    const who = new Set(cover(audience));
    const doneBy = done.filter(
      (d) => d.taskId === r.id && who.has(d.memberId),
    ).length;
    return {
      id: r.id,
      title: r.title,
      auto: r.how === "dues",
      dueOn: r.dueOn,
      closesOn: closesOn(r.dueOn, r.endsOn),
      audience: words(audience),
      done: doneBy,
      total: who.size,
      overdue: today > r.dueOn && doneBy < who.size,
    };
  });
  return listed.sort(
    (a, b) =>
      Number(b.overdue) - Number(a.overdue) ||
      a.dueOn.localeCompare(b.dueOn) ||
      a.title.localeCompare(b.title),
  );
}

export type WhoRow = {
  member: MemberName;
  /** Their account type in the task's term, the table's Member status. */
  status: string | null;
  doneAt: Date | null;
  state: WhoState;
};

/**
 * Everyone a task is for, with when each did it and where they stand today,
 * by name. Someone who sent a form's answers waits for approval, even after
 * the due date: they did their part.
 */
export async function whosDone(db: Database, task: Task): Promise<WhoRow[]> {
  const who = await reachedMembers(
    db,
    await loadAudience(db, task.id),
    task.termId,
  );
  if (who.length === 0) return [];
  const [names, done, typed, submitted, today] = await Promise.all([
    loadMemberNames(db, who),
    db
      .select({
        memberId: taskCompletions.memberId,
        doneAt: taskCompletions.doneAt,
      })
      .from(taskCompletions)
      .where(eq(taskCompletions.taskId, task.id)),
    db
      .select({
        memberId: memberAccountTypes.memberId,
        name: accountTypes.name,
      })
      .from(memberAccountTypes)
      .innerJoin(
        accountTypes,
        eq(accountTypes.id, memberAccountTypes.accountTypeId),
      )
      .where(
        and(
          eq(memberAccountTypes.termId, task.termId),
          inArray(memberAccountTypes.memberId, who),
        ),
      ),
    db
      .select({
        memberId: taskSubmissions.memberId,
        state: taskSubmissions.state,
      })
      .from(taskSubmissions)
      .where(eq(taskSubmissions.taskId, task.id)),
    taskToday(db),
  ]);
  const doneBy = new Map(done.map((d) => [d.memberId, d.doneAt]));
  const typeOf = new Map(typed.map((t) => [t.memberId, t.name]));
  const sent = new Map(submitted.map((s) => [s.memberId, s.state]));
  const stateOf = (id: string): WhoState =>
    doneBy.has(id)
      ? "done"
      : sent.get(id) === "submitted"
        ? "waiting-for-approval"
        : sent.get(id) === "sent-back"
          ? "sent-back"
          : today > task.dueOn
            ? "overdue"
            : "not-yet-due";
  return who
    .flatMap((id) => {
      const member = names.get(id);
      return member
        ? [
            {
              member,
              status: typeOf.get(id) ?? null,
              doneAt: doneBy.get(id) ?? null,
              state: stateOf(id),
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        a.member.lastName.localeCompare(b.member.lastName) ||
        a.member.firstName.localeCompare(b.member.firstName),
    );
}

/**
 * A form task's questions in the order saved, for the officers who manage
 * tasks, the people who approve its answers and the members it's for. Null
 * for anyone else, for a task nobody asked a form of, and for no such task.
 */
export async function getTaskForm(
  db: Database,
  access: Access,
  taskId: string,
): Promise<{ questions: FormQuestion[] } | null> {
  const [task] = await db
    .select({ how: tasks.how })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (task?.how !== "form") return null;
  const mayRead =
    can(access, "create-tasks") ||
    can(access, "approve-form-answers") ||
    (await isTaskFor(db, taskId, access.memberId));
  if (!mayRead) return null;
  const rows = await db
    .select()
    .from(taskQuestions)
    .where(eq(taskQuestions.taskId, taskId))
    .orderBy(asc(taskQuestions.position));
  return {
    questions: rows.map((r) => ({
      id: r.id,
      kind: r.kind as QuestionKind,
      label: r.label,
      required: r.required,
      ...readOptions(r.options),
    })),
  };
}

/** How many members have sent a task's form. */
export async function countSubmissions(
  db: Database,
  taskId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(taskSubmissions)
    .where(eq(taskSubmissions.taskId, taskId));
  return row?.n ?? 0;
}

export type OwnSubmission = {
  state: "submitted" | "approved" | "sent-back";
  answers: Answers;
  submittedAt: Date;
  /** Why it was sent back. */
  note: string | null;
  /** Who sent it back or approved it, by name. */
  decidedBy: string | null;
};

/** What this member sent a task's form, or null when they haven't sent it. */
export async function getOwnSubmission(
  db: Database,
  access: Access,
  taskId: string,
): Promise<OwnSubmission | null> {
  const [row] = await db
    .select()
    .from(taskSubmissions)
    .where(
      and(
        eq(taskSubmissions.taskId, taskId),
        eq(taskSubmissions.memberId, access.memberId),
      ),
    );
  if (!row) return null;
  const decidedBy = row.decidedByMemberId
    ? ((await loadMemberNames(db, [row.decidedByMemberId])).get(
        row.decidedByMemberId,
      )?.name ?? null)
    : null;
  return {
    state: row.state as OwnSubmission["state"],
    answers: row.answers as Answers,
    submittedAt: row.submittedAt,
    note: row.note,
    decidedBy,
  };
}

/**
 * Creates or updates a term's one dues task, due when the dues are, for every
 * account type that pays them (an amount of $0 included), then ticks it off
 * for the members who have nothing left to pay. With no type paying dues, the
 * term has no dues task. Answers the task's id, or null when there is none.
 */
export async function saveDuesTask(
  db: Database,
  term: { id: string; name: string },
  dueOn: string,
): Promise<string | null> {
  const [usual, types] = await Promise.all([
    loadUsualDues(db),
    db
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt)),
  ]);
  const paying = types.filter(
    (t) => (usual.get(term.id)?.get(t.id)?.amount ?? null) !== null,
  );
  if (!paying.length) {
    await db.delete(tasks).where(eq(tasks.duesTermId, term.id));
    return null;
  }
  const [existing] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.duesTermId, term.id));
  const [task] = await db
    .insert(tasks)
    .values({
      title: `Pay ${term.name} dues`,
      termId: term.id,
      dueOn,
      how: "dues",
      duesTermId: term.id,
    })
    .onConflictDoUpdate({ target: tasks.duesTermId, set: { dueOn } })
    .returning({ id: tasks.id });
  await db.delete(taskAudiences).where(eq(taskAudiences.taskId, task!.id));
  await db
    .insert(taskAudiences)
    .values(paying.map((t) => ({ taskId: task!.id, accountTypeId: t.id })));
  const holders = await db
    .select({ memberId: memberAccountTypes.memberId })
    .from(memberAccountTypes)
    .where(eq(memberAccountTypes.termId, term.id));
  await syncDuesTasks(
    db,
    holders.map((h) => h.memberId),
    existing ? undefined : task!.id,
  );
  return task!.id;
}

/** A member's dues task for a term, just ticked off or opened again. */
export type DuesTaskChange = {
  memberId: string;
  termId: string;
  now: "done" | "open";
};

/**
 * Ticks off, or reopens, these members' dues tasks to match what they've
 * paid: done once the term's dues are covered (dues of $0 are covered from
 * the start). Called by everything that changes what a member owes or has
 * paid. A closed task stays as it is, except one only just added, which says
 * nothing about anyone yet. Answers the tasks it ticked off or opened again.
 */
export async function syncDuesTasks(
  db: Database,
  memberIds: readonly string[],
  addedTaskId?: string,
): Promise<DuesTaskChange[]> {
  const changes: DuesTaskChange[] = [];
  if (!memberIds.length) return changes;
  const [rows, today] = await Promise.all([
    db
      .select({
        id: tasks.id,
        termId: tasks.duesTermId,
        dueOn: tasks.dueOn,
        endsOn: terms.endsOn,
      })
      .from(tasks)
      .innerJoin(terms, eq(terms.id, tasks.termId))
      .where(eq(tasks.how, "dues")),
    taskToday(db),
  ]);
  const open = rows.filter(
    (t) => t.id === addedTaskId || today <= closesOn(t.dueOn, t.endsOn),
  );
  if (!open.length) return changes;
  const accounts = await loadAccounts(db, memberIds);
  for (const task of open) {
    const covered: string[] = [];
    const uncovered: string[] = [];
    for (const [memberId, account] of accounts) {
      const dues = account.charges.find(
        (c) => c.kind === "dues" && c.termId === task.termId,
      );
      const done = dues && dues.paidCents >= dues.amountCents;
      (done ? covered : uncovered).push(memberId);
    }
    const note = (rows: { memberId: string }[], now: "done" | "open") => {
      for (const { memberId } of rows) {
        changes.push({ memberId, termId: task.termId!, now });
      }
    };
    if (covered.length) {
      const ticked = await db
        .insert(taskCompletions)
        .values(covered.map((memberId) => ({ taskId: task.id, memberId })))
        .onConflictDoNothing()
        .returning({ memberId: taskCompletions.memberId });
      note(ticked, "done");
    }
    if (uncovered.length) {
      const opened = await db
        .delete(taskCompletions)
        .where(
          and(
            eq(taskCompletions.taskId, task.id),
            inArray(taskCompletions.memberId, uncovered),
          ),
        )
        .returning({ memberId: taskCompletions.memberId });
      note(opened, "open");
    }
  }
  return changes;
}

/**
 * The terms whose dues task can still be ticked off or opened again: there is
 * one, and it hasn't closed. None while tasks are off for the reader.
 */
export async function openDuesTaskTerms(
  db: Database,
  access: Access,
): Promise<Set<string>> {
  if (!(await isOn(db, "tasks", access))) return new Set();
  const [rows, today] = await Promise.all([
    db
      .select({
        termId: tasks.duesTermId,
        dueOn: tasks.dueOn,
        endsOn: terms.endsOn,
      })
      .from(tasks)
      .innerJoin(terms, eq(terms.id, tasks.termId))
      .where(eq(tasks.how, "dues")),
    taskToday(db),
  ]);
  return new Set(
    rows.flatMap((t) =>
      t.termId && today <= closesOn(t.dueOn, t.endsOn) ? [t.termId] : [],
    ),
  );
}
