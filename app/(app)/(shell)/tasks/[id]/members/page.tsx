import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import {
  audienceWords,
  getTask,
  loadAudience,
  taskToday,
  whosDone,
} from "@/server/tasks";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { plural } from "../../../groups/parts";
import { NeedsJavaScript } from "../../needs-javascript";
import { taskDay } from "../../state-label";
import { WhosDone, WhosDoneTabs } from "./whos-done";
import { DownloadWhosDone, WhosDoneFilter } from "./whos-done-filter";

// Who's done: the officers' table of everyone a task is for, for people with
// "Create tasks"; with "Download CSVs" too, it downloads what the table shows.
// A form task's table is also for people with "Approve form answers", who open
// each member's answers from it. Its approver downloads those answers too.
export const instant = false;

export default async function WhosDonePage({
  params,
}: PageProps<"/tasks/[id]/members">) {
  await requireFeature("tasks");
  const { id } = await params;
  const access = await getRequestAccess();
  const manages = Boolean(access && can(access, "create-tasks"));
  const approves = Boolean(access && can(access, "approve-form-answers"));
  const refused = (
    <Page title="Who's done" width="list">
      <NoPermission />
    </Page>
  );
  if (!access || (!manages && !approves)) return refused;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const task = await getTask(db, id);
  // A hand-over task shows who has ticked it on its own page.
  if (!task || task.how === "transition") notFound();
  const reviews =
    approves && task.how === "form" && (await isOn(db, "form-builder", access));
  if (!manages && !reviews) return refused;
  const [rows, words, today, { timeZone }] = await Promise.all([
    whosDone(db, task),
    loadAudience(db, task.id).then((a) => audienceWords(db, a)),
    taskToday(db),
    getChapterSettings(db),
  ]);
  const canDownload =
    can(access, "download-csvs") ||
    (reviews && task.approverMemberId === access.memberId);
  // The dues task follows the term's dues, so it has no edit form.
  const canEdit = manages && task.how !== "dues";
  const shown = rows.map((r) => ({
    id: r.member.id,
    name: r.member.name,
    memberStatus: r.status,
    doneOn: r.doneAt ? formatChapterTime(r.doneAt, timeZone, "MMM d") : null,
    state: r.state,
    href: reviews && r.sent ? `/tasks/${task.id}/members/${r.member.id}` : null,
  }));
  const overdue = today > task.dueOn;
  const hasForm = task.how === "form";
  return (
    <WhosDoneFilter>
      <Page
        title={task.title}
        width="list"
        phoneActionsRow
        tabs={<WhosDoneTabs rows={shown} overdue={overdue} hasForm={hasForm} />}
        sub={
          <p className={cn("text-fg-muted", TYPE.small)}>
            Due {taskDay(task.dueOn)} · For {words} ·{" "}
            {plural(rows.length, "member")}
          </p>
        }
        actions={
          (canDownload || canEdit) && (
            <>
              {canDownload && (
                <DownloadWhosDone taskId={task.id} withAnswers={reviews} />
              )}
              {canEdit && (
                <Link
                  href={`/tasks/${task.id}/edit`}
                  className={buttonClass(
                    "default",
                    "control",
                    "md:h-10 lg:h-10",
                  )}
                >
                  <Pencil aria-hidden />
                  Edit task
                </Link>
              )}
            </>
          )
        }
      >
        <NeedsJavaScript />
        <WhosDone overdue={overdue} hasForm={hasForm} rows={shown} />
      </Page>
    </WhosDoneFilter>
  );
}
