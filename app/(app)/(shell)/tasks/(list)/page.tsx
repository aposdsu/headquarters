import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Flash } from "@/components/ui/flash";
import { Counter } from "@/components/ui/label";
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
import { EventsToClose } from "../events-to-close";
import { ownEventsToClose, ownTaskRows } from "../own-rows";
import { closingPage } from "../../events/[id]/close/close-data";
import { ClosingScreen } from "../../events/[id]/close/closing-screen";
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
  const { task, event } = await searchParams;
  const open = typeof task === "string" ? task : null;
  const openEvent =
    typeof event === "string" && /^[0-9a-f-]{36}$/i.test(event) ? event : null;
  const [progress, tasks, opened, toClose] = await Promise.all([
    ownProgress(),
    // Only Tasks failed: Progress still shows.
    ownTaskRows().catch(() => "failed" as const),
    // The task open in the details panel; one that's gone opens nothing.
    open
      ? taskPage(open, { narrow: true }).catch(() => "failed" as const)
      : null,
    // Only Events to close failed: the rest still shows.
    ownEventsToClose().catch(() => "failed" as const),
  ]);
  // Only an event in the list opens; any other opens nothing.
  const closePanel =
    openEvent &&
    toClose &&
    toClose !== "failed" &&
    toClose.rows.some((e) => e.id === openEvent)
      ? await closingPage(openEvent)
          .then((page) =>
            !page || "forbidden" in page
              ? null
              : {
                  id: openEvent,
                  title: "Close event",
                  body: <ClosingScreen key={page.key} data={page.data} />,
                },
          )
          .catch(() => ({
            id: openEvent,
            title: "Close event",
            body: (
              <Flash variant="danger" action={<TryAgain />}>
                Couldn&rsquo;t load this event.
              </Flash>
            ),
          }))
      : null;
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
  if (!progress && !tasks && !toClose) notFound();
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
        {(tasks || toClose) && (
          <div className="flex flex-col gap-6">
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
            {toClose &&
              (toClose === "failed" ||
                toClose.all ||
                toClose.rows.length > 0) && (
                <section aria-labelledby="events-to-close-title">
                  <h2
                    id="events-to-close-title"
                    className={cn(
                      "mb-2 flex items-center gap-2",
                      TYPE.sectionTitle,
                    )}
                  >
                    Events to close
                    {toClose !== "failed" && !toClose.all && (
                      <Counter>{toClose.rows.length}</Counter>
                    )}
                  </h2>
                  {toClose === "failed" ? (
                    <div className="rounded-md border border-border-default bg-canvas p-4">
                      <Flash variant="danger" action={<TryAgain />}>
                        Couldn&rsquo;t load events to close.
                      </Flash>
                    </div>
                  ) : (
                    <EventsToClose
                      rows={toClose.rows}
                      tabs={toClose.all}
                      panel={closePanel}
                    />
                  )}
                </section>
              )}
          </div>
        )}
      </div>
    </Page>
  );
}
