import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { currentTerm } from "@/server/requirements";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { taskToday } from "@/server/tasks";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { formChoices, formTerms } from "../form-data";
import { TaskForm } from "../task-form";
import { NeedsJavaScript } from "../needs-javascript";

// A new task, from "New task" on Manage requirements. Only people with
// "Create tasks" use it; anyone else is told they don't have permission.
export const instant = false;

export default async function NewTaskPage() {
  await requireFeature("tasks");
  const access = await getRequestAccess();
  if (!access || !can(access, "create-tasks")) {
    return (
      <Page title="New task" width="form">
        <NoPermission />
      </Page>
    );
  }
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const db = getDb();
  const today = await taskToday(db);
  const [terms, current, choices] = await Promise.all([
    formTerms(db, today),
    currentTerm(db),
    formChoices(db, viewer),
  ]);
  const termId =
    terms.find((t) => t.id === current?.id)?.id ?? terms[0]?.id ?? "";
  return (
    <Page title="New task" width="form">
      <NeedsJavaScript />
      <TaskForm
        terms={terms}
        choices={choices}
        initial={{ title: "", instructions: "", termId, dueOn: "", chosen: [] }}
      />
    </Page>
  );
}
