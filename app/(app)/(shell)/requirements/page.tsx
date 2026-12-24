import { ChevronRight, ClipboardList, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { SkeletonRows } from "@/components/ui/skeleton";
import { RequirementLabel } from "@/components/requirement-label";
import { StatusLabel } from "@/components/ui/status-label";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { viewManagedTasks } from "@/server/actions/tasks";
import { behindCounts } from "@/server/progress";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { taskToday } from "@/server/tasks";
import {
  listRequirements,
  listTerms,
  type Requirement,
  termTargets,
} from "@/server/requirements";
import { Page } from "../../_shell/page-frame";
import { amountFigure, KIND_WORDS, outsideCreditLine } from "./figures";
import { NeedsJavaScript } from "./needs-javascript";
import { ManagedTasks, NewTask } from "./managed-tasks";
import { ManageTabs, type ManageTab } from "./manage-tabs";
import { StartDayNote } from "./start-day-note";
import { TermSelect } from "./term-select";

// Manage requirements, behind `requirements`: the requirements list and, for
// people with "Create tasks" while tasks are on, the tasks they set and the
// term's dues task; people with "Approve form answers" get the tasks done by a
// form. Someone with only one of the two lists gets it with no tabs.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string; tab?: string }> };

export default async function RequirementsPage({ searchParams }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  const actor = await getRequestActor();
  // Officers who add credit by hand find each requirement's Credit tab here,
  // but only "Set requirements" makes new ones.
  const sets = Boolean(access && can(access, "set-requirements"));
  const seesRequirements =
    sets || Boolean(access && can(access, "add-credit-by-hand"));
  const db = getDb();
  const [{ term: asked, tab: askedTab }, terms] = await Promise.all([
    searchParams,
    listTerms(db),
  ]);
  const term =
    terms.find((t) => t.id === asked) ?? terms.find((t) => t.isCurrent);
  const editable = Boolean(term?.isCurrent);
  // The tasks they set and the dues task are there for people with "Create
  // tasks" while tasks are on, and the ones done by a form for people with
  // "Approve form answers".
  const managed = term
    ? await viewManagedTasks(db, actor, { termId: term.id })
    : null;
  const tasks = managed?.ok ? managed.data : null;
  // Falling-behind notices used to open this page, so a member with nothing to
  // manage goes to their own Requirements page.
  if (!access || (!seesRequirements && !tasks)) redirect("/tasks");
  const makesTasks = can(access, "create-tasks");
  const tab: ManageTab =
    !seesRequirements || (tasks && askedTab === "tasks")
      ? "tasks"
      : "requirements";
  const requirementCount =
    seesRequirements && tasks && term
      ? (await listRequirements(db, term.id)).length
      : 0;

  return (
    <Page
      title="Manage requirements"
      width="list"
      actions={
        editable &&
        (tab === "tasks"
          ? makesTasks && <NewTask />
          : sets && <NewRequirement />)
      }
    >
      <NeedsJavaScript />
      {seesRequirements && tasks && (
        <ManageTabs
          value={tab}
          requirements={requirementCount}
          tasks={tasks.length}
        />
      )}
      {term && (
        <div className="mb-4">
          <TermSelect value={term.id} terms={terms} />
          {!editable && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              Past terms can&apos;t be changed.
            </p>
          )}
        </div>
      )}
      {tab === "tasks" ? (
        <ManagedTasks
          tasks={tasks ?? []}
          today={await taskToday(db)}
          editable={editable}
          makesTasks={makesTasks}
        />
      ) : (
        <Suspense key={term?.id} fallback={<ListSkeleton />}>
          <List termId={term?.id ?? null} editable={editable} sets={sets} />
        </Suspense>
      )}
    </Page>
  );
}

/** Green on tablet and desktop; the `plus` icon button on phones. */
function NewRequirement() {
  return (
    <Link
      href="/requirements/new"
      aria-label="New requirement"
      className={buttonClass("primary", "control", "max-md:size-9 max-md:px-0")}
    >
      <Plus aria-hidden className="md:hidden" />
      <span aria-hidden className="max-md:hidden">
        New requirement
      </span>
    </Link>
  );
}

function ListSkeleton() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="hidden h-9 border-b border-border-default bg-canvas-subtle lg:block" />
      <div className="lg:hidden">
        <SkeletonRows />
      </div>
      <div className="hidden lg:block">
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </div>
  );
}

// Rows open on click. Prefetching every row would render each requirement's
// page on the server, a database read per row, before anyone clicks.
async function List({
  termId,
  editable,
  sets,
}: {
  termId: string | null;
  editable: boolean;
  sets: boolean;
}) {
  const db = getDb();
  const [rows, targets] = termId
    ? await Promise.all([listRequirements(db, termId), termTargets(db, termId)])
    : [[], new Map<string, { accountType: string; amount: number }[]>()];
  const behind =
    termId && rows.length
      ? await behindCounts(
          db,
          termId,
          rows.map((r) => r.id),
        )
      : new Map<string, number>();
  const behindOn = (r: Requirement) => behind.get(r.id) ?? 0;
  // "Potential New Member 10h", joined by the caller.
  const required = (r: Requirement) =>
    (targets.get(r.id) ?? []).map(
      (t) => `${t.accountType} ${amountFigure(r.kind, t.amount)}`,
    );
  // A past term's rows open the requirement as it was set for that term.
  const termQuery = editable || !termId ? "" : `?term=${termId}`;
  if (!rows.length) return <Empty editable={editable && sets} />;
  return (
    <>
      {termId && <StartDayNote termId={termId} className="mb-4" />}
      <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
        <ul className="lg:hidden">
          {rows.map((r) => (
            <li
              key={r.id}
              className="border-t border-border-muted first:border-0"
            >
              <Link
                href={`/requirements/${r.id}${termQuery}`}
                prefetch={false}
                className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-3 focus-inside hover:bg-control-hover"
              >
                <span className="min-w-20 flex-1">
                  <RequirementLabel color={r.color}>{r.name}</RequirementLabel>
                  <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
                    {[KIND_WORDS[r.kind], required(r).join(", ")]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {outsideCreditLine(r) && (
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {outsideCreditLine(r)}
                    </span>
                  )}
                </span>
                {behindOn(r) > 0 && (
                  <StatusLabel variant="danger">
                    {behindOn(r)} behind
                  </StatusLabel>
                )}
                <ChevronRight aria-hidden className="size-4 text-fg-muted" />
              </Link>
            </li>
          ))}
        </ul>
        <table className="hidden w-full text-sm leading-5 lg:table">
          <thead className="bg-canvas-subtle text-xs leading-4.5 font-semibold text-fg-muted">
            <tr className="h-9 text-left">
              <th className="px-4 font-semibold">Requirement</th>
              <th className="px-4 font-semibold">Kind</th>
              <th className="px-4 font-semibold">Required</th>
              <th className="px-4 font-semibold">Outside credit</th>
              <th className="px-4 text-right font-semibold">Behind</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className="relative h-11 border-t border-border-muted hover:bg-control-hover"
              >
                <td className="px-4 py-2">
                  {/* The link covers the row, so the whole row opens it. */}
                  <Link
                    href={`/requirements/${r.id}${termQuery}`}
                    prefetch={false}
                    className="after:absolute after:inset-0"
                  >
                    <RequirementLabel color={r.color}>
                      {r.name}
                    </RequirementLabel>
                  </Link>
                </td>
                <td className="px-4 py-2">{KIND_WORDS[r.kind]}</td>
                <td className="px-4 py-2 tabular-nums">
                  {required(r).join(" · ") || (
                    <span className="text-fg-muted">–</span>
                  )}
                </td>
                <td className="px-4 py-2">
                  <OutsideCredit r={r} />
                </td>
                <td
                  className={cn(
                    "px-4 py-2 text-right tabular-nums",
                    behindOn(r) > 0
                      ? "font-semibold text-danger-fg"
                      : "text-fg-muted",
                  )}
                >
                  {behindOn(r)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function OutsideCredit({ r }: { r: Requirement }) {
  if (r.blockHandCredit) {
    return (
      <span className="inline-flex h-5.5 items-center rounded-full border border-border-default px-2 text-xs leading-4.5 font-medium text-fg-muted">
        Hand entry off
      </span>
    );
  }
  if (r.kind === "percentage") return <span className="text-fg-muted">–</span>;
  if (r.cap === null) return <>No cap</>;
  return (
    <span className="tabular-nums">Up to {amountFigure(r.kind, r.cap)}</span>
  );
}

/** Empty state for a whole page: icon, title, one sentence, at most one button. */
function Empty({ editable }: { editable: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
      <ClipboardList aria-hidden className="size-6 text-fg-muted" />
      <h2 className="text-base leading-6 font-semibold">No requirements yet</h2>
      <p className="text-fg-muted">
        Requirements are what members owe each term, like 15 service hours.
      </p>
      {editable && (
        <Link
          href="/requirements/new"
          className={buttonClass("default", "control", "mt-2")}
        >
          New requirement
        </Link>
      )}
    </div>
  );
}
