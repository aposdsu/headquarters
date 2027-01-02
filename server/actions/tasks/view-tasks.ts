import { and, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { type Database } from "../../db/index.ts";
import {
  members,
  taskCompletions,
  taskSubmissions,
  tasks,
} from "../../db/schema.ts";
import { reachedMembers } from "../../audience.ts";
import { isOn } from "../../features/check.ts";
import { currentTerm } from "../../requirements.ts";
import { loadMemberNames } from "../../members/name.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { transitionsOn } from "../../transitions.ts";
import { loadAudience, listManagedTasks, listOwnTasks } from "../../tasks.ts";
import { defineRead, Forbidden, NotFound } from "../define.ts";
import { allIn } from "../../in-turn.ts";
import { FEATURE, audienceInput, ids, taskFields } from "./task-fields.ts";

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
export const approvedFor = (db: Database, taskId: string) =>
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
