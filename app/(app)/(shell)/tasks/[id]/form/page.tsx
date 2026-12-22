import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { TYPE } from "@/components/ui/type";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { countSubmissions, getTask, getTaskForm } from "@/server/tasks";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { NeedsJavaScript } from "../../needs-javascript";
import { FormEditor } from "./form-editor";

// The sections and questions of a task done by a form, for people with "Create tasks".
export const instant = false;

export default async function TaskFormPage({
  params,
}: PageProps<"/tasks/[id]/form">) {
  await requireFeature("tasks");
  await requireFeature("form-builder");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (!can(access, "create-tasks")) {
    return (
      <Page title="Form" width="form">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [task, form] = await Promise.all([
    getTask(db, id),
    getTaskForm(db, access, id),
  ]);
  if (!task || !form) notFound();
  const answered = await countSubmissions(db, id);
  return (
    <Page
      title={`Form for ${task.title}`}
      width="form"
      sub={
        <span className={TYPE.small}>
          Members fill this in from the task.{" "}
          <Link href={`/tasks/${id}`} className="hidden text-link lg:inline">
            Back to the task
          </Link>
        </span>
      }
    >
      <NeedsJavaScript />
      <FormEditor
        // Starts again from what's saved when that changes.
        key={JSON.stringify(form)}
        taskId={id}
        form={form}
        answered={answered}
      />
    </Page>
  );
}
