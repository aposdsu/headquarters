import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { currentTerm } from "@/server/requirements";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { taskToday } from "@/server/tasks";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { formApprovers, formChoices, formTerms } from "../form-data";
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
  const [terms, current, choices, approvers, formBuilder] = await Promise.all([
    formTerms(db, today),
    currentTerm(db),
    formChoices(db, viewer),
    formApprovers(db, viewer),
    isOn(db, "form-builder", access),
  ]);
  const termId =
    terms.find((t) => t.id === current?.id)?.id ?? terms[0]?.id ?? "";
  return (
    <Page title="New task" width="form">
      <NeedsJavaScript />
      <TaskForm
        terms={terms}
        choices={choices}
        approvers={approvers}
        formBuilder={formBuilder}
        initial={{
          title: "",
          instructions: "",
          termId,
          dueOn: "",
          chosen: [],
          how: "tick",
          // The person making the task, when they can approve.
          approverId: approvers.some((a) => a.id === access.memberId)
            ? access.memberId
            : null,
        }}
      />
    </Page>
  );
}
