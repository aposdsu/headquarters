import { ListChecks, Plus, Zap } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import type { ManagedTask } from "@/server/tasks";
import { taskDay } from "../tasks/state-label";
import { TaskRow } from "../tasks/task-list";

// Manage requirements' Tasks tab: the tasks this officer set in the term and
// the term's dues task, each counting who has done it and opening Who's done.

/** Green on tablet and desktop; the `plus` icon button on phones. */
export function NewTask() {
  return (
    <Link
      href="/tasks/new"
      aria-label="New task"
      className={buttonClass(
        "primary",
        "control",
        "max-md:size-10 max-md:px-0",
      )}
    >
      <Plus aria-hidden className="md:hidden" />
      <span aria-hidden className="max-md:hidden">
        New task
      </span>
    </Link>
  );
}

export function ManagedTasks({
  tasks,
  today,
  editable,
}: {
  tasks: ManagedTask[];
  /** The chapter's today, "yyyy-mm-dd". */
  today: string;
  /** The current term: a past term's tasks are read only. */
  editable: boolean;
}) {
  return (
    <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
      {tasks.length === 0 ? (
        <li className="flex flex-col items-start gap-3 px-4 py-3 text-fg-muted">
          You haven&apos;t set any tasks this term.
          {editable && (
            <Link href="/tasks/new" className={buttonClass()}>
              New task
            </Link>
          )}
        </li>
      ) : (
        tasks.map((t) => (
          <TaskRow
            key={t.id}
            href={`/tasks/${t.id}/members`}
            task={{
              id: t.id,
              title: t.title,
              meta: [
                `Due ${taskDay(t.dueOn)}`,
                t.audience && `For ${t.audience}`,
                `${t.done} of ${t.total} done`,
              ]
                .filter(Boolean)
                .join(" · "),
              state:
                today > t.closesOn ? "closed" : t.overdue ? "overdue" : "open",
            }}
            lead={
              t.auto ? (
                <Zap
                  role="img"
                  aria-label="Done automatically"
                  className="size-4 text-fg-muted"
                />
              ) : (
                <ListChecks aria-hidden className="size-4 text-fg-muted" />
              )
            }
          />
        ))
      )}
    </ul>
  );
}
