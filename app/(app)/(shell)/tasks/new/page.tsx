import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { currentTerm } from "@/server/requirements";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { taskToday } from "@/server/tasks";
import { Page } from "../../../_shell/page-frame";
import { formChoices, formTerms } from "../form-data";
import { TaskForm } from "../task-form";

// A new task, from "New task" on Manage requirements. Only people with
// "Create tasks" reach it; to anyone else it isn't there.
export const instant = false;

export default async function NewTaskPage() {
  await requireFeature("tasks");
  const access = await getRequestAccess();
  if (!access || !can(access, "create-tasks")) notFound();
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
      <TaskForm
        terms={terms}
        choices={choices}
        initial={{ title: "", instructions: "", termId, dueOn: "", chosen: [] }}
      />
    </Page>
  );
}
