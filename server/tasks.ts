import { addDays, format, parseISO } from "date-fns";
import { and, asc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "./db/schema.ts";
import { loadMemberNames, type MemberName } from "./members/name.ts";
import { audiences } from "./roles.ts";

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

/** A task's chosen audience, read back from its rows. */
export async function loadAudience(
  db: Database,
  taskId: string,
): Promise<TaskAudience> {
  const rows = await db
    .select()
    .from(taskAudiences)
    .where(eq(taskAudiences.taskId, taskId));
  const ids = (k: "accountTypeId" | "groupId" | "positionId" | "memberId") =>
    rows.flatMap((r) => (r[k] ? [r[k]] : []));
  return {
    accountTypeIds: ids("accountTypeId"),
    groupIds: ids("groupId"),
    positionIds: ids("positionId"),
    memberIds: ids("memberId"),
  };
}

/**
 * The members an audience reaches in a term, still in the chapter, each
 * once: those with a chosen account type (or one that builds on it), those
 * holding any position in a chosen group or a chosen position, and the
 * members chosen by name.
 */
export async function coveredMembers(
  db: Database,
  termId: string,
  audience: TaskAudience,
): Promise<string[]> {
  const reach = await audiences(db, termId);
  const found = new Set(audience.memberIds);
  const add = (key: string) => {
    for (const id of reach.get(key) ?? []) found.add(id);
  };
  for (const id of audience.accountTypeIds) add(`account-type:${id}`);
  for (const id of audience.groupIds) add(`group:${id}`);
  for (const id of audience.positionIds) add(`position:${id}`);
  if (found.size === 0) return [];
  const still = await db
    .select({ id: members.id })
    .from(members)
    .where(and(inArray(members.id, [...found]), isNull(members.removedAt)));
  return still.map((m) => m.id);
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
  return coveredMembers(db, task.termId, await loadAudience(db, taskId));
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

/** What in a term reaches a member: their account types, groups and positions. */
async function memberReach(
  db: Database,
  memberId: string,
  termId: string,
): Promise<SQL> {
  const [held, typed, types] = await Promise.all([
    db
      .select({
        positionId: positionHolders.positionId,
        groupId: positions.groupId,
      })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .where(
        and(
          eq(positionHolders.memberId, memberId),
          eq(positionHolders.termId, termId),
          isNull(positions.deletedAt),
        ),
      ),
    db
      .select({ id: memberAccountTypes.accountTypeId })
      .from(memberAccountTypes)
      .where(
        and(
          eq(memberAccountTypes.memberId, memberId),
          eq(memberAccountTypes.termId, termId),
        ),
      ),
    db
      .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
      .from(accountTypes),
  ]);
  // A member's account type reaches tasks for every type it builds on.
  const buildsOn = new Map(types.map((t) => [t.id, t.buildsOnId]));
  const typeIds: string[] = [];
  for (const t of typed) {
    for (
      let type: string | null | undefined = t.id, seen = 0;
      type && seen < types.length;
      type = buildsOn.get(type), seen++
    ) {
      typeIds.push(type);
    }
  }
  const any = (column: AnyPgColumn, ids: string[]) =>
    ids.length ? [inArray(column, ids)] : [];
  return or(
    eq(taskAudiences.memberId, memberId),
    ...any(taskAudiences.accountTypeId, typeIds),
    ...any(
      taskAudiences.groupId,
      held.map((h) => h.groupId),
    ),
    ...any(
      taskAudiences.positionId,
      held.map((h) => h.positionId),
    ),
  )!;
}

export type OwnTask = {
  id: string;
  title: string;
  dueOn: string;
  closesOn: string;
  doneAt: Date | null;
  state: TaskState;
};

/**
 * A member's tasks in a term, in the Tasks section's three tabs. To do puts
 * overdue first, then soonest due; Done and Closed are newest first. A task
 * the member did stays in Done after it closes.
 */
export async function listOwnTasks(
  db: Database,
  memberId: string,
  where: { termId: string },
): Promise<{ todo: OwnTask[]; done: OwnTask[]; closed: OwnTask[] }> {
  const [reach, today] = await Promise.all([
    memberReach(db, memberId, where.termId),
    taskToday(db),
  ]);
  const rows = await db
    .selectDistinct({
      id: tasks.id,
      title: tasks.title,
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
    .where(and(eq(tasks.termId, where.termId), reach));
  const own: OwnTask[] = rows.map((r) => {
    const closes = closesOn(r.dueOn, r.endsOn);
    return {
      id: r.id,
      title: r.title,
      dueOn: r.dueOn,
      closesOn: closes,
      doneAt: r.doneAt,
      state: taskState({ dueOn: r.dueOn, closesOn: closes }, r.doneAt, today),
    };
  });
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
  termId: string;
  termName: string;
  dueOn: string;
  closesOn: string;
  createdByMemberId: string | null;
};

/** One task, or null when there's none with this id. */
export async function getTask(db: Database, id: string): Promise<Task | null> {
  const [row] = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      instructions: tasks.instructions,
      termId: tasks.termId,
      termName: terms.name,
      dueOn: tasks.dueOn,
      endsOn: terms.endsOn,
      createdByMemberId: tasks.createdByMemberId,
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
 * "Actives, PNMs": the account types' plural names, then the groups,
 * positions and members chosen, for an officer's line about a task.
 */
export async function audienceWords(
  db: Database,
  audience: TaskAudience,
): Promise<string> {
  const [types, chosenGroups, chosenPositions, names] = await Promise.all([
    audience.accountTypeIds.length
      ? db
          .select({ name: accountTypes.name, plural: accountTypes.pluralName })
          .from(accountTypes)
          .where(inArray(accountTypes.id, audience.accountTypeIds))
          .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name))
      : [],
    audience.groupIds.length
      ? db
          .select({ name: groups.name })
          .from(groups)
          .where(inArray(groups.id, audience.groupIds))
          .orderBy(asc(groups.name))
      : [],
    audience.positionIds.length
      ? db
          .select({ name: positions.name })
          .from(positions)
          .where(inArray(positions.id, audience.positionIds))
          .orderBy(asc(positions.name))
      : [],
    loadMemberNames(db, audience.memberIds),
  ]);
  return [
    ...types.map((t) => t.plural || t.name),
    ...chosenGroups.map((g) => g.name),
    ...chosenPositions.map((p) => p.name),
    ...audience.memberIds.flatMap((id) => {
      const n = names.get(id);
      return n ? [n.name] : [];
    }),
  ].join(", ");
}

export type ManagedTask = {
  id: string;
  title: string;
  dueOn: string;
  closesOn: string;
  audience: string;
  done: number;
  total: number;
  overdue: boolean;
};

/**
 * The tasks someone set in a term, for Manage requirements: overdue first,
 * then by due date, each with how many of the members it's for have done it.
 */
export async function listManagedTasks(
  db: Database,
  memberId: string,
  termId: string,
): Promise<ManagedTask[]> {
  const [rows, today] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        dueOn: tasks.dueOn,
        endsOn: terms.endsOn,
      })
      .from(tasks)
      .innerJoin(terms, eq(terms.id, tasks.termId))
      .where(
        and(eq(tasks.termId, termId), eq(tasks.createdByMemberId, memberId)),
      ),
    taskToday(db),
  ]);
  const listed = await Promise.all(
    rows.map(async (r): Promise<ManagedTask> => {
      const audience = await loadAudience(db, r.id);
      const [who, words] = await Promise.all([
        coveredMembers(db, termId, audience),
        audienceWords(db, audience),
      ]);
      const done = who.length
        ? await db
            .select({ memberId: taskCompletions.memberId })
            .from(taskCompletions)
            .where(
              and(
                eq(taskCompletions.taskId, r.id),
                inArray(taskCompletions.memberId, who),
              ),
            )
        : [];
      return {
        id: r.id,
        title: r.title,
        dueOn: r.dueOn,
        closesOn: closesOn(r.dueOn, r.endsOn),
        audience: words,
        done: done.length,
        total: who.length,
        overdue: today > r.dueOn && done.length < who.length,
      };
    }),
  );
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
};

/** Everyone a task is for, with when each did it, by name. */
export async function whosDone(db: Database, task: Task): Promise<WhoRow[]> {
  const who = await coveredMembers(
    db,
    task.termId,
    await loadAudience(db, task.id),
  );
  if (who.length === 0) return [];
  const [names, done, typed] = await Promise.all([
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
  ]);
  const doneBy = new Map(done.map((d) => [d.memberId, d.doneAt]));
  const typeOf = new Map(typed.map((t) => [t.memberId, t.name]));
  return who
    .flatMap((id) => {
      const member = names.get(id);
      return member
        ? [
            {
              member,
              status: typeOf.get(id) ?? null,
              doneAt: doneBy.get(id) ?? null,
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
