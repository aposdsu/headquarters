import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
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
import { ownTaskRows } from "../own-rows";
import { taskPage } from "../[id]/task-body";
import { TaskTabs } from "../task-list";
import { NeedsJavaScript } from "../needs-javascript";

// Requirements: everything a member owes the chapter this term. Progress, a
// row for each requirement, and Tasks, beside it on desktop. Each section is
// there while its feature is on; with neither, the page isn't found.
export const instant = false;

export default async function RequirementsPage({
  searchParams,
}: PageProps<"/tasks">) {
  await connection();
  const { task } = await searchParams;
  const open = typeof task === "string" ? task : null;
  const [progress, tasks, opened] = await Promise.all([
    ownProgress(),
    // Only Tasks failed: Progress still shows.
    ownTaskRows().catch(() => "failed" as const),
    // The task open in the details panel; one that's gone opens nothing.
    open
      ? taskPage(open, { narrow: true }).catch(() => "failed" as const)
      : null,
  ]);
  const panel =
    !open || !opened || !tasks || tasks === "failed"
      ? null
      : opened === "failed"
        ? {
            id: open,
            title:
              Object.values(tasks)
                .flat()
                .find((t) => t.id === open)?.title ?? "Task",
            body: (
              <Flash variant="danger" action={<TryAgain />}>
                Couldn&rsquo;t load this task.
              </Flash>
            ),
          }
        : { id: open, ...opened };
  if (!progress && !tasks) notFound();
  return (
    <Page title="Requirements" width="list">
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
              <TaskTabs tasks={tasks} panel={panel} />
            )}
          </section>
        )}
      </div>
    </Page>
  );
}
