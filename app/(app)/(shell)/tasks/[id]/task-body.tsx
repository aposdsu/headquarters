import { isUuid } from "@/lib/uuid";
import { Pencil, ListChecks, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ActionBar } from "@/components/ui/details-panel";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { listMoneyTerms } from "@/server/dues";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import {
  doneAt,
  getOwnSubmission,
  getTask,
  getTaskForm,
  isTaskFor,
  taskFrom,
  taskState,
  taskToday,
} from "@/server/tasks";
import { loadTransition } from "@/server/transitions";
import {
  actionBar,
  actionBarButton,
  DetailGrid,
  sideButton,
} from "../../groups/parts";
import { ANSWERS_LABEL, STATE_LABEL, taskDay } from "../state-label";
import { decidedLine, doneDay } from "../words";
import { AnswersBox } from "./answers-box";
import { TransitionTask } from "./transition";
import { MarkDone } from "./mark-done";
import { ApprovedFirst, ClosedFirst } from "./unsent-answers";

// A task: what to do and by when, and for the member it's for, marking it
// done, or for a task done by a form, filling it in and seeing its answers go
// through. Officers who manage tasks also reach Who's done and Edit task, and
// people who approve form answers reach a form task's Who's done. A position's transition task has its own body, for the people in it and those
// who can complete it for them. Its own page and the details panel beside
// Tasks both show it; the panel arranges it as on phones at every width.

/** A task's title and body; null when it's not there or not this member's. */
export async function taskPage(
  id: string,
  { narrow = false }: { narrow?: boolean } = {},
): Promise<{ title: string; body: ReactNode } | null> {
  await requireFeature("tasks");
  const [actor, access] = await Promise.all([
    getRequestActor(),
    getRequestAccess(),
  ]);
  if (!actor || !access || !isUuid(id)) return null;
  const db = getDb();
  const task = await getTask(db, id);
  if (!task) return null;
  if (task.how === "transition") {
    const [on, transition, forMe, { timeZone }] = await Promise.all([
      isOn(db, "transitions", access),
      loadTransition(db, { taskId: task.id }),
      isTaskFor(db, task.id, actor.memberId),
      getChapterSettings(db),
    ]);
    const canComplete = access.isAdmin || access.onExecutiveBoard;
    if (!on || !transition) return null;
    if (!forMe && !canComplete && !can(access, "manage-groups-and-positions")) {
      return null;
    }
    return {
      title: task.title,
      body: (
        <TransitionTask
          transition={transition}
          memberId={actor.memberId}
          canComplete={canComplete}
          timeZone={timeZone}
          narrow={narrow}
        />
      ),
    };
  }
  const manages = can(access, "create-tasks");
  const byForm = task.how === "form";
  const [forMe, formOn] = await Promise.all([
    isTaskFor(db, task.id, actor.memberId),
    byForm ? isOn(db, "form-builder", access) : false,
  ]);
  const reviews = formOn && can(access, "approve-form-answers");
  // A task is shown to the members it's for, the officers who manage tasks
  // and, for a form, the people who approve its answers.
  if (!forMe && !manages && !reviews) return null;

  const [done, today, from, { timeZone }, own] = await Promise.all([
    doneAt(db, task.id, actor.memberId),
    taskToday(db),
    taskFrom(db, task),
    getChapterSettings(db),
    byForm && forMe ? getOwnSubmission(db, access, task.id) : null,
  ]);
  const form = byForm && forMe ? await getTaskForm(db, access, task.id) : null;
  const auto = task.how === "dues";
  const seesDues =
    auto &&
    can(access, "manage-dues-and-fees") &&
    (await isOn(db, "dues", access));
  const moneyTerm = seesDues
    ? (await listMoneyTerms(db)).find((t) => t.id === task.termId)
    : undefined;
  const state = forMe ? taskState(task, done, today) : null;
  const closed = today > task.closesOn;
  // A form task's label follows its answers: approved, then closed, then
  // where the answers stand.
  const label =
    byForm && forMe
      ? own?.state === "approved"
        ? ANSWERS_LABEL.approved
        : closed
          ? STATE_LABEL.closed
          : own
            ? ANSWERS_LABEL[own.state]
            : state && STATE_LABEL[state]
      : state && STATE_LABEL[state];
  const open =
    byForm && forMe && formOn && !closed && own?.state !== "approved";
  const answerLink = `/tasks/${task.id}/answer`;
  // Answers sent earlier can still be approved after the task closes, which
  // isn't what stopped a member sending changes.
  const approvedFirst =
    own?.state === "approved" &&
    own.decidedAt !== null &&
    formatChapterTime(own.decidedAt, timeZone, "yyyy-MM-dd") <= task.closesOn;
  // What this member typed on this device and can't send any more.
  const typed = {
    taskId: task.id,
    memberId: actor.memberId,
    sentAt: own?.submittedAt.getTime() ?? null,
  };

  const officerButtons = (manages || reviews) && (
    <div
      className={
        narrow
          ? "flex gap-2 [&>*]:flex-1"
          : "flex gap-2 md:flex-col md:gap-0 max-md:[&>*]:flex-1"
      }
    >
      <Link
        href={`/tasks/${task.id}/members`}
        className={buttonClass("default", "control", narrow ? "" : sideButton)}
      >
        <Users aria-hidden />
        Completion
      </Link>
      {manages && byForm && formOn && (
        <Link
          href={`/tasks/${task.id}/form`}
          className={buttonClass(
            "default",
            "control",
            narrow ? "" : sideButton,
          )}
        >
          <ListChecks aria-hidden />
          Edit form
        </Link>
      )}
      {manages && !auto && (
        <Link
          href={`/tasks/${task.id}/edit`}
          className={buttonClass(
            "default",
            "control",
            narrow ? "" : sideButton,
          )}
        >
          <Pencil aria-hidden />
          Edit task
        </Link>
      )}
    </div>
  );
  const officer =
    manages && auto ? (
      <div className="flex flex-col gap-2">
        {officerButtons}
        <div className={cn("text-fg-muted", TYPE.small)}>
          <p>The app keeps this task in step with {task.termName} dues.</p>
          {seesDues && (
            <Link
              href={`/money?tab=dues-and-fees${moneyTerm ? `&term=${moneyTerm.slug}` : ""}`}
              className="text-link"
            >
              Dues and fees
            </Link>
          )}
        </div>
      </div>
    ) : (
      officerButtons
    );

  const body = (
    <DetailGrid
      narrow={narrow}
      head={
        <>
          {label && (
            <span className="flex flex-wrap items-center gap-2">
              <StatusLabel variant={label.variant}>{label.text}</StatusLabel>
              {own?.state === "approved" && (
                <span className={cn("text-fg-muted", TYPE.small)}>
                  {decidedLine(own, actor.memberId, timeZone)}
                </span>
              )}
            </span>
          )}
          <p className={cn("text-fg-muted", TYPE.small)}>
            Due {taskDay(task.dueOn)}
            {from && ` · From ${from}`}
          </p>
          {!byForm && state === "done" && done && !auto && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              You marked it done on {doneDay(done, timeZone)}.
            </p>
          )}
          {state === "closed" && !byForm && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              This task closed on {taskDay(task.closesOn)}, so it can&apos;t be
              changed.
            </p>
          )}
          {byForm && forMe && closed && own?.state !== "approved" && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              This task closed on {taskDay(task.closesOn)}, so the answers
              can&apos;t change.
            </p>
          )}
          {own?.state === "sent-back" && !closed && (
            <Flash variant="danger" className="mt-2">
              <strong>
                Sent back{own.decidedBy ? ` by ${own.decidedBy}` : ""}:
              </strong>{" "}
              {own.note}
            </Flash>
          )}
        </>
      }
      side={
        <>
          {!byForm && state && state !== "closed" && !auto && (
            <MarkDone id={task.id} done={state === "done"} />
          )}
          {open && !own && (
            <ActionBar className={actionBar}>
              <Link
                href={answerLink}
                className={buttonClass("primary", "control", actionBarButton)}
              >
                Fill in the form
              </Link>
            </ActionBar>
          )}
          {open && own?.state === "sent-back" && (
            <ActionBar className={actionBar}>
              <Link
                href={answerLink}
                className={buttonClass("primary", "control", actionBarButton)}
              >
                Edit answers
              </Link>
            </ActionBar>
          )}
          {open && own?.state === "submitted" && !narrow && (
            <Link
              href={answerLink}
              className={buttonClass(
                "default",
                "control",
                "w-full max-lg:hidden",
              )}
            >
              Edit answers
            </Link>
          )}
          {officer}
        </>
      }
      main={
        <>
          {approvedFirst ? (
            <ApprovedFirst {...typed} />
          ) : (
            form &&
            closed && (
              <ClosedFirst
                {...typed}
                sections={form.sections}
                questions={form.questions}
                sent={own?.answers ?? {}}
              />
            )
          )}
          {auto && state && state !== "closed" ? (
            <Flash
              variant="info"
              action={
                <Link href="/owe" className="text-link">
                  What I owe
                </Link>
              }
            >
              Completed automatically when your dues are paid in full.
            </Flash>
          ) : (
            task.instructions && (
              <p className={cn("max-w-[720px] whitespace-pre-line", TYPE.body)}>
                {task.instructions}
              </p>
            )
          )}
          {own && form && (
            <AnswersBox
              title="Your answers"
              sections={form.sections}
              questions={form.questions}
              answers={own.answers}
              files={{ taskId: task.id, info: own.files, timeZone }}
            />
          )}
          {open && own?.state === "submitted" && (
            <div className={narrow ? undefined : "lg:hidden"}>
              <Link
                href={answerLink}
                className={buttonClass("default", "control")}
              >
                Edit answers
              </Link>
            </div>
          )}
        </>
      }
    />
  );
  return { title: task.title, body };
}
