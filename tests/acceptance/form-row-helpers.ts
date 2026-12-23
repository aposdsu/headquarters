import { getDb } from "../../server/db/index.ts";
import {
  byId,
  inDays,
  makeFormTask,
  sendAnswers,
  type Person,
} from "./task-forms-helpers";

/**
 * Three form tasks for one member: one they haven't sent, one waiting for
 * approval though its due date has passed, and one sent back after it too.
 */
export async function formTasksInEveryState(
  officer: Person,
  member: Person,
  t: string,
) {
  const make = async (title: string, dueOn: string) => {
    const task = await makeFormTask({
      officer,
      members: [member],
      questions: [{ kind: "short", label: "Full name", required: true }],
      title: `${title} ${t}`,
    });
    await getDb().$client.query("update tasks set due_on = $2 where id = $1", [
      task.id,
      dueOn,
    ]);
    return { ...task, dueOn };
  };
  const unsent = await make("Unsent form", inDays(20));
  const waiting = await make("Waiting form", inDays(-3));
  const back = await make("Returned form", inDays(-2));
  for (const task of [waiting, back]) {
    await sendAnswers(
      task.id,
      member,
      byId(task.questions, { "Full name": "Fran" }),
    );
  }
  const { sendBackSubmission } = await import("../../server/actions/tasks.ts");
  const r = await sendBackSubmission(
    getDb(),
    { memberId: officer.id },
    { taskId: back.id, memberId: member.id, note: "Sign page 2." },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { unsent, waiting, back };
}
