import { viewOwnTasks } from "@/server/actions/tasks";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { loadPositionNames } from "@/server/position-names";
import { getRequestActor } from "@/server/request";
import { loadTransition } from "@/server/transitions";
import { rowLine } from "./[id]/transition";
import type { TaskRowView } from "./task-list";
import { taskMeta } from "./words";

/** The signed-in member's task rows by tab, or null while tasks are off for them. */
export async function ownTaskRows(): Promise<Record<
  "todo" | "done" | "closed",
  TaskRowView[]
> | null> {
  const db = getDb();
  const actor = await getRequestActor();
  const [result, { timeZone }] = await Promise.all([
    viewOwnTasks(db, actor, {}),
    getChapterSettings(db),
  ]);
  if (!result.ok || !actor) return null;
  // A hand-over to do says what's next for this member after its due date.
  const handOvers = result.data.todo.filter((t) => t.how === "transition");
  const called = handOvers.length ? await loadPositionNames(db) : undefined;
  const next = new Map(
    await Promise.all(
      handOvers.map(async (t) => {
        const h = await loadTransition(db, { taskId: t.id }, called);
        return [t.id, h && rowLine(h, actor.memberId)] as const;
      }),
    ),
  );
  const view = (list: typeof result.data.todo) =>
    list.map((t) => ({
      id: t.id,
      title: t.title,
      meta: [taskMeta(t, timeZone), next.get(t.id)].filter(Boolean).join(" · "),
      auto: t.how === "dues" || t.event !== undefined,
      handOver: t.how === "transition",
      form: t.how === "form",
      answers: t.answers?.state,
      href: t.event?.href,
      state: t.state,
    }));
  return {
    todo: view(result.data.todo),
    done: view(result.data.done),
    closed: view(result.data.closed),
  };
}
