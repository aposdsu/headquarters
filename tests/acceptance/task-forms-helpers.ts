// Helpers for the task form specs. Every test makes its own officer, members,
// account type and task, with names no other test uses, so parallel tests never
// share anything and nothing seeded is changed.
//
// Forms are built with `saveForm` and answers sent with `submitForm`, the
// actions the screens call, so these helpers never depend on how the questions
// and answers are stored. What they read back is what the data model fixes: a
// question's kind, label and whether it is required, and a submission's state
// and its answers by question id.
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  rolePermissions,
  roles,
  taskQuestions,
  taskSubmissions,
} from "../../server/db/schema.ts";
import {
  LAST_TERM,
  THIS_TERM,
  makeAccountType,
  makeMember,
  tag,
} from "./roster-helpers";

export { tag };

export type Person = Awaited<ReturnType<typeof makeMember>>;

export type Question = {
  kind:
    | "short"
    | "paragraph"
    | "choice"
    | "checkboxes"
    | "dropdown"
    | "date"
    | "file";
  label: string;
  required?: boolean;
  options?: { label: string }[];
};

/** The task actions, loaded when used so this file reads before they exist. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const actions = () => import("../../server/actions/tasks.ts") as Promise<any>;

export function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/** A member with a sign-in who can create tasks and approve form answers. */
export async function makeOfficer(): Promise<Person> {
  const officer = await makeMember({
    firstName: "Olive",
    lastName: `Officer${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Form officer ${tag()}` })
    .returning({ id: roles.id });
  await db.insert(rolePermissions).values(
    ["create-tasks", "approve-form-answers"].map((permission) => ({
      roleId: role!.id,
      permission,
    })),
  );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
  return officer;
}

/** An account type of its own with one member who can sign in, this term. */
export async function newAudience(label = "Filler") {
  const t = tag();
  const type = await makeAccountType(`Form type ${t}`);
  const member = await makeMember({
    firstName: "Fran",
    lastName: `${label}${t}`,
    signIn: true,
    typeId: type.id,
  });
  return { t, type, member };
}

/** The saved questions in the order shown, with the ids answers go by. */
export async function readQuestions(taskId: string) {
  return getDb()
    .select({
      id: taskQuestions.id,
      kind: taskQuestions.kind,
      label: taskQuestions.label,
      required: taskQuestions.required,
    })
    .from(taskQuestions)
    .where(eq(taskQuestions.taskId, taskId))
    .orderBy(asc(taskQuestions.position));
}

export async function readSubmissions(taskId: string) {
  return getDb()
    .select()
    .from(taskSubmissions)
    .where(eq(taskSubmissions.taskId, taskId));
}

/** Sets a submission's state directly: approving comes with a later feature. */
export async function setSubmissionState(
  taskId: string,
  member: { id: string },
  state: "submitted" | "approved" | "sent-back",
) {
  await getDb()
    .update(taskSubmissions)
    .set({ state })
    .where(
      and(
        eq(taskSubmissions.taskId, taskId),
        eq(taskSubmissions.memberId, member.id),
      ),
    );
}

type Made = {
  officer: Person;
  /** The members the task is for. */
  members: Person[];
  questions: Question[];
  title?: string;
  /** The person who approves; the officer to start. */
  approver?: Person;
  /** A past term makes a task that has already closed. */
  closed?: boolean;
};

/** A task done by a form, with its form built, made the way its screens do. */
export async function makeFormTask(input: Made) {
  const { createTask, saveForm } = await actions();
  const db = getDb();
  const actor = { memberId: input.officer.id };
  const title = input.title ?? `Transcript ${tag()}`;
  const made = await createTask(db, actor, {
    title,
    termId: input.closed ? LAST_TERM : THIS_TERM,
    // The seeded Spring 2026 ended in May 2026, so a task due before that
    // closes then, whatever day the suite runs on.
    dueOn: input.closed ? "2026-03-01" : inDays(10),
    how: "form",
    approverMemberId: (input.approver ?? input.officer).id,
    audience: { memberIds: input.members.map((m) => m.id) },
  });
  if (!made.ok) throw new Error(`createTask: ${JSON.stringify(made)}`);
  const id = made.data.id as string;
  const saved = await saveForm(db, actor, {
    taskId: id,
    sections: [],
    questions: input.questions,
  });
  if (!saved.ok) throw new Error(`saveForm: ${JSON.stringify(saved)}`);
  return { id, title, questions: await readQuestions(id) };
}

/** Answers by question label, turned into the by-question-id form actions take. */
export function byId(
  questions: { id: string; label: string }[],
  answers: Record<string, string | string[]>,
) {
  return Object.fromEntries(
    Object.entries(answers).map(([label, value]) => {
      const q = questions.find((x) => x.label === label);
      if (!q) throw new Error(`No question "${label}"`);
      return [q.id, value];
    }),
  );
}

/** Sends a member's answers the way the form's Send answers button does. */
export async function sendAnswers(
  taskId: string,
  member: { id: string },
  answers: Record<string, unknown>,
) {
  const { submitForm } = await actions();
  const r = await submitForm(
    getDb(),
    { memberId: member.id },
    {
      taskId,
      answers,
    },
  );
  if (!r.ok) throw new Error(`submitForm: ${JSON.stringify(r)}`);
}

/**
 * A submission written straight into the table, for a task that has already
 * closed (the action refuses those, and the browser's clock can't be moved).
 */
export async function insertSubmission(
  taskId: string,
  member: { id: string },
  answers: Record<string, unknown>,
  state: "submitted" | "approved" | "sent-back" = "submitted",
) {
  await getDb()
    .insert(taskSubmissions)
    .values({ taskId, memberId: member.id, answers, state });
}
