import { Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { RequirementLabel } from "@/components/requirement-label";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { handCreditByMember, listCredits } from "@/server/credit";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { loadRoster } from "@/server/members/roster";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import {
  chapterTypes,
  getRequirement,
  listTargets,
  listTerms,
  requirementTermIds,
  type Requirement,
} from "@/server/requirements";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { amountFigure, KIND_WORDS, outsideCreditLine } from "../figures";
import { NeedsJavaScript } from "../needs-javascript";
import { AdjustmentsBox } from "./adjust";
import { loadAdjustable, loadAdjustments } from "./adjustments";
import { AddCredit, CreditTab } from "./credit";
import { ProgressTable } from "./progress";
import { loadProgressTable } from "./progress-data";
import { RequirementTabs } from "./tabs";

// One requirement: its header and three tabs: Progress (everyone's progress
// on it, the tab it opens on), Credit, and Required amounts (what each
// account type owes, and members adjusted one by one). Officers with "Set
// requirements" or "Add credit by hand" see it; Required amounts only the
// first, since it shows why one member's amount was changed. Only a current
// term's requirement can be changed.
export const instant = false;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ term?: string; tab?: string }>;
};

export default async function RequirementPage({ params, searchParams }: Props) {
  await requireFeature("requirements");
  const access = await getRequestAccess();
  const sets = Boolean(access && can(access, "set-requirements"));
  const adds = Boolean(access && can(access, "add-credit-by-hand"));
  if (!access || (!sets && !adds)) {
    return (
      <Page title="Requirement" width="list">
        <NoPermission />
      </Page>
    );
  }
  const [{ id }, { term: asked, tab: askedTab }] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const [termIds, terms] = await Promise.all([
    requirementTermIds(db, id),
    listTerms(db),
  ]);
  // The term asked for, else the current one, else the latest it was set for.
  const current = terms.find((t) => t.isCurrent);
  const termId =
    termIds.find((t) => t === asked) ??
    termIds.find((t) => t === current?.id) ??
    termIds[0];
  const r = termId ? await getRequirement(db, id, termId) : null;
  if (!r) notFound();
  const term = terms.find((t) => t.id === termId)!;
  const cap = outsideCreditLine(r);
  const canAdd = adds && term.isCurrent;
  const tab =
    sets && askedTab === "required-amounts"
      ? "required-amounts"
      : askedTab === "credit"
        ? "credit"
        : "progress";
  const viewer = canAdd ? await getRequestViewer() : null;
  const [credits, { timeZone }, roster, progress] = await Promise.all([
    listCredits(db, { requirementId: r.id, termId: term.id }),
    getChapterSettings(db),
    viewer ? loadRoster(db, viewer) : null,
    loadProgressTable(db, r),
  ]);
  const requirement = {
    id: r.id,
    name: r.name,
    color: r.color,
    kind: r.kind,
    cap: r.cap,
    parts: r.partIds.map((id, i) => ({ id, name: r.parts[i] })),
  };
  // Their own row is shown but can't be chosen: nobody adds their own credit.
  const members = (roster?.members ?? []).map((m) => {
    const me = m.id === access.memberId;
    return {
      id: m.id,
      name: m.name,
      initials: m.initials,
      detail: me
        ? "You can't add credit for yourself."
        : [m.pnmClass, m.status?.name].filter(Boolean).join(" · "),
      disabled: me,
    };
  });

  return (
    <Page
      title={r.name}
      width="list"
      phoneActionsRow
      actions={
        term.isCurrent &&
        (sets || (canAdd && !r.blockHandCredit)) && (
          <>
            {sets && (
              <Link
                href={`/requirements/${r.id}/edit`}
                className={buttonClass("default")}
              >
                <Pencil aria-hidden />
                Edit
              </Link>
            )}
            {canAdd && !r.blockHandCredit && (
              <AddCredit
                requirement={requirement}
                members={members}
                handSoFar={handCreditByMember(credits)}
                meId={access.memberId}
              />
            )}
          </>
        )
      }
    >
      <NeedsJavaScript />
      <div className="flex flex-wrap items-center gap-2">
        <RequirementLabel color={r.color}>{r.name}</RequirementLabel>
        <span className={cn("text-fg-muted", TYPE.small)}>
          {[KIND_WORDS[r.kind], term.name, cap].filter(Boolean).join(" · ")}
        </span>
      </div>
      {r.parts.length > 0 && (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          Parts: {r.parts.join(", ")}
        </p>
      )}

      <div className="mt-4">
        <RequirementTabs
          tabs={[
            { value: "progress", label: "Progress", count: progress.owing },
            { value: "credit", label: "Credit", count: credits.length },
            ...(sets
              ? [
                  {
                    value: "required-amounts" as const,
                    label: "Required amounts",
                  },
                ]
              : []),
          ]}
          value={tab}
        />
      </div>
      {tab === "progress" ? (
        <div role="tabpanel" aria-label="Progress">
          <ProgressTable
            requirement={{ id: r.id, name: r.name, kind: r.kind }}
            members={progress.members}
            types={progress.types}
            linked={sets}
          />
        </div>
      ) : tab === "credit" ? (
        <CreditTab
          requirement={requirement}
          credits={credits.map(({ createdAt, ...c }) => ({
            ...c,
            date: formatChapterTime(createdAt, timeZone, "MMM d"),
          }))}
          blocked={r.blockHandCredit}
          canDelete={canAdd}
          meId={access.memberId}
        />
      ) : (
        <RequiredAmounts
          requirement={r}
          viewer={access}
          editable={term.isCurrent}
        />
      )}
    </Page>
  );
}

/** What each account type owes, and the members adjusted one by one. */
async function RequiredAmounts({
  requirement: r,
  viewer,
  editable,
}: {
  requirement: Requirement;
  viewer: { memberId: string };
  editable: boolean;
}) {
  const db = getDb();
  const [types, targets, adjustments, members] = await Promise.all([
    chapterTypes(db),
    listTargets(db, r.id, r.termId),
    loadAdjustments(db, viewer, r),
    editable ? loadAdjustable(db, r) : [],
  ]);
  const names = new Map(types.map((t) => [t.id, t.name]));
  return (
    <div
      role="tabpanel"
      aria-label="Required amounts"
      className="grid gap-4 lg:grid-cols-2 lg:gap-6"
    >
      <section className="self-start overflow-hidden rounded-md border border-border-default">
        <header className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 className={TYPE.itemTitle}>By account type</h2>
          {editable && (
            <Link
              href={`/requirements/${r.id}/edit#targets`}
              className="relative ml-auto text-link before:absolute before:inset-x-0 before:top-1/2 before:min-h-11 before:-translate-y-1/2 hover:underline lg:before:hidden pointer-coarse:before:block"
            >
              Edit amounts
            </Link>
          )}
        </header>
        <ul>
          {targets.length === 0 && (
            // Placeholder copy, not yet worded by the designer.
            <li className="px-4 py-3 text-fg-muted">
              The chapter has no account types yet.
            </li>
          )}
          {targets.map((t) => (
            <li
              key={t.accountTypeId}
              className="flex items-baseline gap-2 border-t border-border-muted px-4 py-3 first:border-0"
            >
              <span className="min-w-0 flex-1">
                {names.get(t.accountTypeId)}
              </span>
              {t.amount === null ? (
                <span className="text-fg-muted">Doesn&apos;t owe it</span>
              ) : (
                <span className="tabular-nums">
                  {amountFigure(r.kind, t.amount)}
                  {t.fromAccountTypeId &&
                    `, from ${names.get(t.fromAccountTypeId)}`}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      <AdjustmentsBox
        requirement={{ id: r.id, name: r.name, kind: r.kind }}
        adjustments={adjustments}
        members={members}
        editable={editable}
      />
    </div>
  );
}
