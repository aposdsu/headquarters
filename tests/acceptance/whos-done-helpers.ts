// Helpers for the Completion table specs. Every test makes its own officer, account type, members and task
// (with a title only it uses), so parallel tests never share anything and nothing seeded changes.
// Tasks are made through the action, then given the way they are done (a form, or the dues) with SQL,
// because the form builder isn't what these tests are about; a member's answers and approvals are
// written as the rows approving a form leaves, since nothing here drives that screen.
//
// The browser can't pin the clock, so a due date is days away from today, never the boundary: three
// days past is overdue and four days ahead is not yet due on whatever day (and in whichever time
// zone) the suite runs.
import { eq } from "drizzle-orm";
import { createTask } from "../../server/actions/tasks.ts";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  rolePermissions,
  roles,
  taskCompletions,
  taskSubmissions,
  tasks,
} from "../../server/db/schema.ts";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";

export { THIS_TERM, makeAccountType, makeMember, tag };

/** A "yyyy-mm-dd" date this many days from today (UTC), for a due date. */
export function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A member with a sign-in whose grants are "Create tasks" and, unless `download` is false, "Download
 * CSVs", this term.
 */
export async function makeTaskOfficer(
  lastName: string,
  { download = true }: { download?: boolean } = {},
) {
  const db = getDb();
  const officer = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Tasks ${tag()}` })
    .returning({ id: roles.id });
  const permissions = ["create-tasks", ...(download ? ["download-csvs"] : [])];
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
  return officer;
}

/** A member with a sign-in whose only grant is "Download CSVs", this term. */
export async function makeCsvOnly(lastName: string) {
  const db = getDb();
  const member = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Csv ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "download-csvs" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

/**
 * A task for everyone with an account type, made as `officer`. `dueIn` is days from today (negative
 * is past due). `how` is how it's done: "tick" (the default), "form" or "dues".
 */
export async function arrangeTask(
  officer: { id: string },
  task: {
    title: string;
    typeId: string;
    dueIn: number;
    how?: "tick" | "form" | "dues";
  },
): Promise<string> {
  const db = getDb();
  const r = await createTask(
    db,
    { memberId: officer.id },
    {
      title: task.title,
      termId: THIS_TERM,
      dueOn: inDays(task.dueIn),
      audience: { accountTypeIds: [task.typeId] },
    },
  );
  if (!r.ok) throw new Error(`Making a task failed: ${JSON.stringify(r)}`);
  if (task.how && task.how !== "tick") {
    await db
      .update(tasks)
      .set({ how: task.how })
      .where(eq(tasks.id, r.data.id));
  }
  return r.data.id;
}

/** The member sent their form in and nobody has decided on it. */
export async function submit(
  taskId: string,
  member: { id: string },
  state: "submitted" | "sent-back" = "submitted",
) {
  await getDb()
    .insert(taskSubmissions)
    .values({ taskId, memberId: member.id, answers: {}, state });
}

/** The member is done: a form task's answers approved, or a task they ticked. */
export async function finish(
  taskId: string,
  member: { id: string },
  { approved = false }: { approved?: boolean } = {},
) {
  const db = getDb();
  if (approved) {
    await db
      .insert(taskSubmissions)
      .values({ taskId, memberId: member.id, answers: {}, state: "approved" });
  }
  await db.insert(taskCompletions).values({ taskId, memberId: member.id });
}
