import { isUuid } from "@/lib/uuid";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { reachedMembers } from "@/server/audience";
import { getTask, loadAudience, taskToday } from "@/server/tasks";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import {
  chosenIds,
  formApprovers,
  formChoices,
  formTerms,
} from "../../form-data";
import { TaskForm } from "../../task-form";
import { NeedsJavaScript } from "../../needs-javascript";

// Changing a task, for people with "Create tasks".
export const instant = false;

export default async function EditTaskPage({
  params,
}: PageProps<"/tasks/[id]/edit">) {
  await requireFeature("tasks");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !can(access, "create-tasks")) {
    return (
      <Page title="Edit task" width="form">
        <NoPermission />
      </Page>
    );
  }
  const viewer = await getRequestViewer();
  if (!viewer || !isUuid(id)) notFound();
  const db = getDb();
  const task = await getTask(db, id);
  // A hand-over task is changed only through its hand-over, so it has no edit
  // form. Neither has the dues task, whose page says what it follows.
  if (!task || task.how === "transition") notFound();
  if (task.how === "dues") redirect(`/tasks/${task.id}`);
  const [today, audience] = await Promise.all([
    taskToday(db),
    loadAudience(db, task.id),
  ]);
  const [terms, choices, covered, approvers, formBuilder] = await Promise.all([
    formTerms(db, today, task.termId),
    formChoices(db, viewer),
    reachedMembers(db, audience, task.termId),
    formApprovers(db, viewer),
    isOn(db, "form-builder", access),
  ]);
  return (
    <Page title={`Edit ${task.title}`} width="form">
      <NeedsJavaScript />
      <TaskForm
        task={{ id: task.id, title: task.title, covers: covered.length }}
        terms={terms}
        choices={choices}
        approvers={approvers}
        formBuilder={formBuilder}
        initial={{
          title: task.title,
          instructions: task.instructions,
          termId: task.termId,
          dueOn: task.dueOn,
          chosen: chosenIds(audience),
          how: task.how === "form" ? "form" : "tick",
          approverId: task.approverMemberId,
        }}
      />
    </Page>
  );
}
