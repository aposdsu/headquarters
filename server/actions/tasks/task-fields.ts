import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { type Database } from "../../db/index.ts";
import { members, taskAudiences, tasks, terms } from "../../db/schema.ts";
import { isOn } from "../../features/check.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { type TaskAudience } from "../../tasks.ts";
import { Forbidden, InvalidInput, NotFound } from "../define.ts";

export const FEATURE = "tasks" as const;

export const ids = z.array(z.uuid()).max(500).default([]);

export const audienceInput = z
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

export const taskFields = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the task a title.")
    .max(200, "Keep the title to 200 characters or fewer."),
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
export async function needTerm(tx: Database, termId: string) {
  const [term] = await tx
    .select({ id: terms.id })
    .from(terms)
    .where(eq(terms.id, termId));
  if (!term) throw new NotFound("That term");
}

/** Writes a task's audience, one row per choice, in place of what it had. */
export async function saveAudience(
  tx: Database,
  taskId: string,
  a: TaskAudience,
) {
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

export const columns = (input: Fields) => ({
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
export async function checkHow(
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
    throw new InvalidInput(
      "approverMemberId",
      "Choose someone who can approve form answers.",
    );
  }
}

/** The dues task follows the term's dues, so it isn't edited or deleted by hand. */
export async function refuseDuesTask(tx: Database, taskId: string) {
  const [task] = await tx
    .select({ how: tasks.how })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (task?.how === "dues") throw new Forbidden();
}
