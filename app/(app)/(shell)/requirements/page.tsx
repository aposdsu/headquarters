import { ChevronRight, ClipboardList, Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { SkeletonRows } from "@/components/ui/skeleton";
import { RequirementLabel } from "@/components/requirement-label";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import {
  listRequirements,
  listTerms,
  type Requirement,
} from "@/server/requirements";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { capFigure, KIND_WORDS, outsideCreditLine } from "./figures";
import { NeedsJavaScript } from "./needs-javascript";
import { TermSelect } from "./term-select";

// Manage requirements (DESIGN.md › Requirements, credit and tasks › Manage
// requirements), behind `requirements`. The Tasks tab comes with tasks, so
// for now the page is the requirements list with no tabs. Required amounts
// (#88) and who's behind (progress) come with their tickets: until then the
// table shows "–" and 0.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function RequirementsPage({ searchParams }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  if (!access || !can(access, "set-requirements")) {
    return (
      <Page title="Manage requirements" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [{ term: asked }, terms] = await Promise.all([
    searchParams,
    listTerms(db),
  ]);
  const term =
    terms.find((t) => t.id === asked) ?? terms.find((t) => t.isCurrent);
  const editable = Boolean(term?.isCurrent);

  return (
    <Page
      title="Manage requirements"
      width="list"
      actions={editable && <NewRequirement />}
    >
      <NeedsJavaScript />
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
      <Suspense key={term?.id} fallback={<ListSkeleton />}>
        <List termId={term?.id ?? null} editable={editable} />
      </Suspense>
    </Page>
  );
}

/** Green on tablet and desktop; the `plus` icon button on phones. */
function NewRequirement() {
  return (
    <Link
      href="/requirements/new"
      aria-label="New requirement"
      className={buttonClass(
        "primary",
        "control",
        "max-md:size-10 max-md:px-0",
      )}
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
}: {
  termId: string | null;
  editable: boolean;
}) {
  const rows = termId ? await listRequirements(getDb(), termId) : [];
  // A past term's rows open the requirement as it was set for that term.
  const termQuery = editable || !termId ? "" : `?term=${termId}`;
  if (!rows.length) return <Empty editable={editable} />;
  return (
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
              className="flex min-h-11 items-center gap-2 px-4 py-3 hover:bg-control-hover"
            >
              <span className="min-w-0 flex-1">
                <RequirementLabel color={r.color}>{r.name}</RequirementLabel>
                <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
                  {KIND_WORDS[r.kind]}
                </span>
                {outsideCreditLine(r) && (
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {outsideCreditLine(r)}
                  </span>
                )}
              </span>
              <ChevronRight aria-hidden className="size-4 text-fg-muted" />
            </Link>
          </li>
        ))}
      </ul>
      <table className="hidden w-full text-sm leading-5 lg:table">
        <thead className="bg-canvas-subtle text-xs leading-[18px] font-semibold text-fg-muted">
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
                  <RequirementLabel color={r.color}>{r.name}</RequirementLabel>
                </Link>
              </td>
              <td className="px-4 py-2">{KIND_WORDS[r.kind]}</td>
              <td className="px-4 py-2 text-fg-muted">–</td>
              <td className="px-4 py-2">
                <OutsideCredit r={r} />
              </td>
              <td className="px-4 py-2 text-right text-fg-muted tabular-nums">
                0
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OutsideCredit({ r }: { r: Requirement }) {
  if (r.blockHandCredit) {
    return (
      <span className="inline-flex h-[22px] items-center rounded-full border border-border-default px-2 text-xs leading-[18px] font-medium text-fg-muted">
        Hand entry off
      </span>
    );
  }
  if (r.kind === "percentage") return <span className="text-fg-muted">–</span>;
  if (r.cap === null) return <>No cap</>;
  return <span className="tabular-nums">Up to {capFigure(r.kind, r.cap)}</span>;
}

/** DESIGN.md › Empty state, the whole-page kind. */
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
