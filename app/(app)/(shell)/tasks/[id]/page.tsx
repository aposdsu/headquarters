import { Pencil, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import {
  doneAt,
  getTask,
  isTaskFor,
  taskFrom,
  taskState,
  taskToday,
} from "@/server/tasks";
import { loadTransition } from "@/server/transitions";
import { Page } from "../../../_shell/page-frame";
import { DetailGrid, sideButton } from "../../groups/parts";
import { STATE_LABEL, taskDay } from "../state-label";
import { doneDay } from "../words";
import { TransitionTask } from "./transition";
import { MarkDone } from "./mark-done";
import { NeedsJavaScript } from "../needs-javascript";

// A task: what to do and by when, and for the member it's for, marking it
// done. Officers who manage tasks also reach Who's done and Edit task. A
// position's transition task has its own body, for the people in it and those
// who can complete it for them.
export const instant = false;

export default async function TaskPage({ params }: PageProps<"/tasks/[id]">) {
  await requireFeature("tasks");
  const { id } = await params;
  const [actor, access] = await Promise.all([
    getRequestActor(),
    getRequestAccess(),
  ]);
  if (!actor || !access || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const task = await getTask(db, id);
  if (!task) notFound();
  if (task.how === "transition") {
    const [on, transition, forMe, { timeZone }] = await Promise.all([
      isOn(db, "transitions", access),
      loadTransition(db, { taskId: task.id }),
      isTaskFor(db, task.id, actor.memberId),
      getChapterSettings(db),
    ]);
    const canComplete = access.isAdmin || access.onExecutiveBoard;
    if (!on || !transition) notFound();
    if (!forMe && !canComplete && !can(access, "manage-groups-and-positions")) {
      notFound();
    }
    return (
      <Page title={task.title} width="list">
        <NeedsJavaScript />
        <TransitionTask
          transition={transition}
          memberId={actor.memberId}
          canComplete={canComplete}
          timeZone={timeZone}
        />
      </Page>
    );
  }
  const manages = can(access, "create-tasks");
  const forMe = await isTaskFor(db, task.id, actor.memberId);
  // A task is shown to the members it's for and to the officers who manage tasks.
  if (!forMe && !manages) notFound();

  const [done, today, from, { timeZone }] = await Promise.all([
    doneAt(db, task.id, actor.memberId),
    taskToday(db),
    taskFrom(db, task),
    getChapterSettings(db),
  ]);
  const auto = task.how === "dues";
  const state = forMe ? taskState(task, done, today) : null;
  const label = state && STATE_LABEL[state];

  const officer = manages && (
    <div className="flex gap-2 md:flex-col md:gap-0 max-md:[&>*]:flex-1">
      <Link
        href={`/tasks/${task.id}/members`}
        className={buttonClass("default", "control", sideButton)}
      >
        <Users aria-hidden />
        Who&rsquo;s done
      </Link>
      {!auto && (
        <Link
          href={`/tasks/${task.id}/edit`}
          className={buttonClass("default", "control", sideButton)}
        >
          <Pencil aria-hidden />
          Edit task
        </Link>
      )}
    </div>
  );

  return (
    <Page title={task.title} width="list">
      <NeedsJavaScript />
      <DetailGrid
        head={
          <>
            {label && (
              <span>
                <StatusLabel variant={label.variant}>{label.text}</StatusLabel>
              </span>
            )}
            <p className={cn("text-fg-muted", TYPE.small)}>
              Due {taskDay(task.dueOn)}
              {from && ` · From ${from}`}
            </p>
            {state === "done" && done && !auto && (
              <p className={cn("text-fg-muted", TYPE.small)}>
                You marked it done on {doneDay(done, timeZone)}.
              </p>
            )}
            {state === "closed" && (
              <p className={cn("text-fg-muted", TYPE.small)}>
                This task closed on {taskDay(task.closesOn)}, so it can&apos;t
                be changed.
              </p>
            )}
          </>
        }
        side={
          <>
            {state && state !== "closed" && !auto && (
              <MarkDone id={task.id} done={state === "done"} />
            )}
            {officer}
          </>
        }
        main={
          auto && state && state !== "closed" ? (
            <Flash
              variant="info"
              action={
                <Link href="/owe" className="text-link">
                  What I owe
                </Link>
              }
            >
              This ticks itself off when the Treasurer records your dues in full
              or changes them to $0.00.
            </Flash>
          ) : (
            task.instructions && (
              <p className={cn("max-w-[720px] whitespace-pre-line", TYPE.body)}>
                {task.instructions}
              </p>
            )
          )
        }
      />
    </Page>
  );
}
