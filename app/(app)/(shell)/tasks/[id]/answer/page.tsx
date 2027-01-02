import { isUuid } from "@/lib/uuid";
import { notFound, redirect } from "next/navigation";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { getUploadSettings } from "@/server/storage/files";
import { isFileAnswer } from "@/server/task-form-model";
import { deletedUploads } from "@/server/task-uploads";
import {
  getOwnSubmission,
  getTask,
  getTaskForm,
  isTaskFor,
  taskToday,
} from "@/server/tasks";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { NeedsJavaScript } from "../../needs-javascript";
import { AnswerForm } from "./answer-form";

// The form a member fills in for a task, and changes until it is approved or
// the task closes. After that the task page shows the answers, read only.
export const instant = false;

export default async function AnswerPage({
  params,
}: PageProps<"/tasks/[id]/answer">) {
  await requireFeature("tasks");
  await requireFeature("form-builder");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !isUuid(id)) notFound();
  const db = getDb();
  const task = await getTask(db, id);
  if (!task || task.how !== "form") notFound();
  // Only the members it's for fill it in.
  if (!(await isTaskFor(db, task.id, access.memberId))) {
    return (
      <Page title="Form" width="form">
        <NoPermission />
      </Page>
    );
  }
  const [form, own, today, uploadSettings, { timeZone }, gone] =
    await Promise.all([
      getTaskForm(db, access, id),
      getOwnSubmission(db, access, id),
      taskToday(db),
      getUploadSettings(db),
      getChapterSettings(db),
      deletedUploads(db, { taskId: id, memberId: access.memberId }),
    ]);
  if (!form) notFound();
  if (own?.state === "approved" || today > task.closesOn) {
    redirect(`/tasks/${id}`);
  }
  // Each file sent before says what it is, or that HQ has since deleted it.
  const initial = Object.fromEntries(
    Object.entries(own?.answers ?? {}).map(([question, answer]) => {
      if (!isFileAnswer(answer)) return [question, answer];
      const info = own?.files[answer.fileId];
      return [
        question,
        {
          ...answer,
          contentType: info?.contentType,
          size: info?.size,
          deleted: !info || info.deletedAt !== null,
        },
      ];
    }),
  );
  return (
    <Page
      title={task.title}
      width="form"
      titleInContent={form.sections.length > 0}
    >
      <NeedsJavaScript />
      <AnswerForm
        key={own?.submittedAt.getTime() ?? "new"}
        taskId={id}
        memberId={access.memberId}
        taskTitle={task.title}
        sections={form.sections}
        questions={form.questions}
        initial={initial}
        gone={gone}
        uploadSettings={uploadSettings}
        sentAt={own?.submittedAt.getTime() ?? null}
        timeZone={timeZone}
      />
    </Page>
  );
}
