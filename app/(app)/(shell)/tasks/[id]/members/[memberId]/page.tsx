import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getSubmission, getTask, loadForm, taskToday } from "@/server/tasks";
import { Page } from "../../../../../_shell/page-frame";
import { DetailGrid } from "../../../../groups/parts";
import { NoPermission } from "../../../../settings/frame";
import { NeedsJavaScript } from "../../../needs-javascript";
import { decidedLine } from "../../../words";
import { AnswersBox } from "../../answers-box";
import { Decide, Reopen } from "./decide";

// One member's answers to a task's form, for people with "Approve form
// answers" to approve or send back.
export const instant = false;

const UUID = /^[0-9a-f-]{36}$/i;

const LABEL = {
  submitted: { variant: "attention", text: "Waiting for approval" },
  approved: { variant: "success", text: "Approved" },
  "sent-back": { variant: "danger", text: "Sent back" },
} as const;

export default async function SubmissionPage({
  params,
}: PageProps<"/tasks/[id]/members/[memberId]">) {
  await requireFeature("form-builder");
  const { id, memberId } = await params;
  const access = await getRequestAccess();
  if (!access || !can(access, "approve-form-answers")) {
    return (
      // Placeholder copy, not yet worded by the designer.
      <Page title="Answers" width="list">
        <NoPermission />
      </Page>
    );
  }
  if (!UUID.test(id) || !UUID.test(memberId)) notFound();
  const db = getDb();
  const [task, sent] = await Promise.all([
    getTask(db, id),
    getSubmission(db, access, id, memberId),
  ]);
  if (task?.how !== "form" || !sent) notFound();
  const [form, today, { timeZone }] = await Promise.all([
    loadForm(db, task.id),
    taskToday(db),
    getChapterSettings(db),
  ]);
  const label = LABEL[sent.state];
  const target = { taskId: task.id, memberId: sent.memberId };
  return (
    <Page title={sent.name} width="list" backLabel={task.title}>
      <NeedsJavaScript />
      <DetailGrid
        head={
          <>
            <p className={cn("text-fg-muted", TYPE.small)}>
              <Link
                href={`/tasks/${task.id}/members`}
                className="text-link underline"
              >
                {task.title}
              </Link>{" "}
              · Sent{" "}
              {formatChapterTime(
                sent.submittedAt,
                timeZone,
                "EEE, MMM d, h:mm a",
              )}
            </p>
            <p className="flex flex-wrap items-center gap-2">
              <StatusLabel variant={label.variant}>{label.text}</StatusLabel>
              {sent.state !== "submitted" && (
                <span className={cn("text-fg-muted", TYPE.small)}>
                  {decidedLine(sent, access.memberId, timeZone)}
                </span>
              )}
            </p>
            {sent.state === "sent-back" && sent.note && (
              <Flash variant="danger" className="mt-2">
                {sent.note}
              </Flash>
            )}
          </>
        }
        side={
          sent.state === "submitted" && (
            <Decide
              {...target}
              name={sent.name}
              submittedAt={sent.submittedAt.toISOString()}
            />
          )
        }
        main={
          sent.accountDeleted ? (
            // Placeholder copy, not yet worded by the designer.
            <p className="rounded-md border border-border-default bg-canvas px-4 py-3 text-fg-muted">
              Their answers were deleted with their account.
            </p>
          ) : (
            <AnswersBox
              // Placeholder copy, not yet worded by the designer.
              title="Answers"
              sections={form.sections}
              questions={form.questions}
              answers={sent.answers}
              files={{ taskId: task.id, info: sent.files, timeZone }}
            />
          )
        }
        remove={
          sent.state === "approved" &&
          !sent.accountDeleted &&
          today <= task.termEndsOn && <Reopen {...target} />
        }
      />
    </Page>
  );
}
