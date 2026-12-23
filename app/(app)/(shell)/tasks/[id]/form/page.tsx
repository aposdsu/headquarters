import { notFound } from "next/navigation";
import { KeptPage } from "@/components/kept-page";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { notFoundOrKept } from "@/server/kept-page";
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
      <KeptPage lost="not-allowed">
        <Page title="Form" width="form">
          <NoPermission />
        </Page>
      </KeptPage>
    );
  }
  const db = getDb();
  const [task, form] = await Promise.all([
    getTask(db, id),
    getTaskForm(db, access, id),
  ]);
  if (!task || !form) return notFoundOrKept();
  const answered = await countSubmissions(db, id);
  const version = JSON.stringify([form, task.deleteUploads]);
  return (
    <KeptPage version={version}>
      <FormEditor
        // Starts again from what's saved when that changes.
        key={version}
        taskId={id}
        taskTitle={task.title}
        form={form}
        deleteUploads={task.deleteUploads}
        answered={answered}
      >
        <NeedsJavaScript />
      </FormEditor>
    </KeptPage>
  );
}
