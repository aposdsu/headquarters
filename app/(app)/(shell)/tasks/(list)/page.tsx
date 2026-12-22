import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { viewOwnTasks } from "@/server/actions/tasks";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { loadTransition } from "@/server/transitions";
import { Page } from "../../../_shell/page-frame";
import { MutedRow } from "../../groups/parts";
import { ownProgress } from "../../requirements/own-progress";
import {
  OWES_NOTHING,
  ProgressRows,
  ProgressSummary,
} from "../../requirements/progress-rows";
import { ProgressSortMenu } from "../../requirements/progress-sort";
import { TryAgain } from "../../requirements/try-again";
import { rowLine } from "../[id]/transition";
import { TaskTabs, type TaskRowView } from "../task-list";
import { taskMeta } from "../words";
import { NeedsJavaScript } from "../needs-javascript";

// Requirements: everything a member owes the chapter this term. Progress, a
// row for each requirement, and Tasks, beside it on desktop. Each section is
// there while its feature is on; with neither, the page isn't found.
export const instant = false;

/** The member's tasks by tab, null while tasks are off for them, or "failed". */
async function ownTasks(): Promise<
  Record<"todo" | "done" | "closed", TaskRowView[]> | null | "failed"
> {
  const db = getDb();
  try {
    const actor = await getRequestActor();
    const [result, { timeZone }] = await Promise.all([
      viewOwnTasks(db, actor, {}),
      getChapterSettings(db),
    ]);
    if (!result.ok || !actor) return null;
    // A hand-over to do says what's next for this member after its due date.
    const next = new Map(
      await Promise.all(
        result.data.todo
          .filter((t) => t.how === "transition")
          .map(async (t) => {
            const h = await loadTransition(db, { taskId: t.id });
            return [t.id, h && rowLine(h, actor.memberId)] as const;
          }),
      ),
    );
    const view = (list: typeof result.data.todo) =>
      list.map((t) => ({
        id: t.id,
        title: t.title,
        meta: [taskMeta(t, timeZone), next.get(t.id)]
          .filter(Boolean)
          .join(" · "),
        auto: t.how === "dues" || t.event !== undefined,
        handOver: t.how === "transition",
        href: t.event?.href,
        state: t.state,
      }));
    return {
      todo: view(result.data.todo),
      done: view(result.data.done),
      closed: view(result.data.closed),
    };
  } catch {
    // Only Tasks failed: Progress still shows.
    return "failed";
  }
}

export default async function RequirementsPage() {
  await connection();
  const [progress, tasks] = await Promise.all([ownProgress(), ownTasks()]);
  if (!progress && !tasks) notFound();
  return (
    <Page title="Requirements" width="full">
      <NeedsJavaScript />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        {progress && (
          <section aria-labelledby="progress-title">
            <div className="mb-2 flex flex-wrap items-center gap-x-2">
              <h2 id="progress-title" className={TYPE.sectionTitle}>
                Progress
              </h2>
              {progress.rows.length > 0 && (
                <span
                  className={cn(
                    "ml-auto flex items-center gap-2 text-fg-muted",
                    TYPE.small,
                  )}
                >
                  <ProgressSummary rows={progress.rows} />
                  <ProgressSortMenu sort={progress.sort} of="Progress" />
                </span>
              )}
            </div>
            <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
              {progress.rows.length === 0 ? (
                <MutedRow>{OWES_NOTHING}</MutedRow>
              ) : (
                <ProgressRows rows={progress.rows} own counts />
              )}
            </ul>
          </section>
        )}
        {tasks && (
          <section aria-labelledby="tasks-title">
            <h2 id="tasks-title" className={cn("mb-2", TYPE.sectionTitle)}>
              Tasks
            </h2>
            {tasks === "failed" ? (
              <div className="rounded-md border border-border-default bg-canvas p-4">
                <Flash variant="danger" action={<TryAgain />}>
                  Couldn&rsquo;t load your tasks.
                </Flash>
              </div>
            ) : (
              <TaskTabs tasks={tasks} />
            )}
          </section>
        )}
      </div>
    </Page>
  );
}
