import { isUuid } from "@/lib/uuid";
import { Pencil } from "lucide-react";
import { type ComponentProps, type ReactNode, Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { RequirementLabel } from "@/components/requirement-label";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { handCreditByMember, listCredits } from "@/server/credit";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { loadProgressTable } from "@/server/progress-table";
import { requirementTotals } from "@/server/progress";
import { loadRoster } from "@/server/members/roster";
import { getPreference } from "@/server/preferences";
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
import { StartDayNote } from "../start-day-note";
import { ProgressTable } from "./progress";
import {
  HiddenTotalsDownload,
  RequirementTotalsBox,
  TotalsBoxLoading,
} from "./totals-box";
import {
  ChosenTotalsGrid,
  RequirementTotalsToggle,
  TotalsChoice,
} from "./totals-choice";
import { RequirementTabs, type TabValue } from "./tabs";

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
      <Page title="Requirement" width="full">
        <NoPermission />
      </Page>
    );
  }
  const [{ id }, { term: asked, tab: askedTab }] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!isUuid(id)) notFound();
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
  // Everyone's progress loads behind its own skeleton, so the page shows
  // without waiting for it.
  const progress = Promise.all([
    loadProgressTable(db, r),
    requirementTotals(db, { requirementId: r.id, termId: r.termId }),
  ]).then(([table, totals]) => ({ ...table, totals }));
  const [credits, { timeZone }, roster] = await Promise.all([
    listCredits(db, {
      requirementId: r.id,
      termId: term.id,
      viewer: access,
    }),
    getChapterSettings(db),
    viewer ? loadRoster(db, viewer) : null,
  ]);
  const tabs = [
    { value: "progress" as const, label: "Progress" },
    { value: "credit" as const, label: "Credit", count: credits.length },
    ...(sets
      ? [{ value: "required-amounts" as const, label: "Required amounts" }]
      : []),
  ];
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
      photoUrl: m.photoUrl,
      detail: me
        ? "You can't add credit for yourself."
        : [m.pnmClass, m.status?.name].filter(Boolean).join(" · "),
      disabled: me,
    };
  });

  const hidden =
    (await getPreference(db, access, "requirement-totals")) === "hidden";
  return (
    <TotalsChoice hidden={hidden}>
      <Page
        title={r.name}
        width="full"
        phoneActionsRow
        actions={
          <>
            {tab !== "required-amounts" && <RequirementTotalsToggle />}
            {term.isCurrent && (sets || (canAdd && !r.blockHandCredit)) && (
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
            )}
          </>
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
          <Suspense
            fallback={
              <div aria-busy>
                <RequirementTabs tabs={tabs} value={tab} />
              </div>
            }
          >
            <TabsWithCount tabs={tabs} value={tab} progress={progress} />
          </Suspense>
        </div>
        {tab === "progress" ? (
          <div role="tabpanel" aria-label="Progress">
            <Suspense>
              <StartDayNote termId={term.id} className="mt-4" />
            </Suspense>
            <Suspense fallback={<ProgressLoading title={term.name} />}>
              <ProgressPanel
                requirement={{ id: r.id, name: r.name, kind: r.kind }}
                progress={progress}
                linked={sets}
                term={{ id: term.id, name: term.name }}
                canDownload={can(access, "download-csvs")}
              />
            </Suspense>
          </div>
        ) : tab === "credit" ? (
          <Suspense fallback={<CreditLoading title={term.name} />}>
            <CreditPanel
              requirement={{ id: r.id, kind: r.kind }}
              progress={progress}
              term={{ id: term.id, name: term.name }}
              canDownload={can(access, "download-csvs")}
            >
              <CreditTab
                requirement={requirement}
                credits={credits.map(({ createdAt, ...c }) => ({
                  ...c,
                  date: formatChapterTime(createdAt, timeZone, "MMM d"),
                }))}
                blocked={r.blockHandCredit}
                canDelete={canAdd}
                meId={access.memberId}
                trailing={
                  <HiddenTotalsDownload
                    requirement={{ id: r.id }}
                    termId={term.id}
                    canDownload={can(access, "download-csvs")}
                  />
                }
              />
            </CreditPanel>
          </Suspense>
        ) : (
          <RequiredAmounts
            requirement={r}
            viewer={access}
            editable={term.isCurrent}
          />
        )}
      </Page>
    </TotalsChoice>
  );
}

type ProgressTableData = Awaited<ReturnType<typeof loadProgressTable>> & {
  totals: Awaited<ReturnType<typeof requirementTotals>>;
};

/** The tabs, with the Progress counter once it's counted. */
async function TabsWithCount({
  tabs,
  value,
  progress,
}: {
  tabs: ComponentProps<typeof RequirementTabs>["tabs"];
  value: TabValue;
  progress: Promise<ProgressTableData>;
}) {
  const { owing } = await progress;
  return (
    <RequirementTabs
      tabs={tabs.map((t) =>
        t.value === "progress" ? { ...t, count: owing } : t,
      )}
      value={value}
    />
  );
}

async function ProgressPanel({
  requirement,
  progress,
  linked,
  term,
  canDownload,
}: {
  requirement: { id: string; name: string; kind: Requirement["kind"] };
  progress: Promise<ProgressTableData>;
  linked: boolean;
  term: { id: string; name: string };
  canDownload: boolean;
}) {
  const { members, types, totals } = await progress;
  return (
    <ProgressTable
      requirement={requirement}
      members={members}
      types={types}
      linked={linked}
      termId={term.id}
      termName={term.name}
      totals={totals}
      canDownload={canDownload}
    />
  );
}

/** The Progress tab while it loads: the table's header row and 5 skeleton rows, and the totals box's shape. */
function ProgressLoading({ title }: { title: string }) {
  return (
    <ChosenTotalsGrid boxes={<TotalsBoxLoading title={title} />}>
      <div
        aria-busy
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas lg:mt-0"
      >
        <div className="h-9 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </ChosenTotalsGrid>
  );
}

/** The Credit tab with the requirement's totals beside it. */
async function CreditPanel({
  requirement,
  progress,
  term,
  canDownload,
  children,
}: {
  requirement: { id: string; kind: Requirement["kind"] };
  progress: Promise<ProgressTableData>;
  term: { id: string; name: string };
  canDownload: boolean;
  children: ReactNode;
}) {
  const { totals } = await progress;
  return (
    <ChosenTotalsGrid
      boxes={
        <RequirementTotalsBox
          requirement={requirement}
          termId={term.id}
          termName={term.name}
          totals={totals}
          canDownload={canDownload}
        />
      }
    >
      {children}
    </ChosenTotalsGrid>
  );
}

/** The Credit tab while the totals load. */
function CreditLoading({ title }: { title: string }) {
  return (
    <ChosenTotalsGrid boxes={<TotalsBoxLoading title={title} />}>
      <div aria-busy className="mt-4 lg:mt-0" />
    </ChosenTotalsGrid>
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
  const anyAtZero = targets.some((t) => t.amount === 0);
  return (
    <div
      role="tabpanel"
      aria-label="Required amounts"
      className="grid gap-4 lg:grid-cols-2 lg:gap-6"
    >
      <div className="self-start">
        <section className="overflow-hidden rounded-md border border-border-default">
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
        {anyAtZero && (
          <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
            A type set to 0 still has this requirement. Its members show as Met.
          </p>
        )}
      </div>
      <AdjustmentsBox
        requirement={{ id: r.id, name: r.name, kind: r.kind }}
        adjustments={adjustments}
        members={members}
        editable={editable}
      />
    </div>
  );
}
