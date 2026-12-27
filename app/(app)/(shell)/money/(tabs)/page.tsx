import { Suspense } from "react";
import { z } from "zod";
import { SkeletonRows } from "@/components/ui/skeleton";
import { LEDGER_SORTS } from "@/lib/ledger-sort";
import { lastPage, readPaging, type Paging } from "@/lib/paging";
import { listBudgets, seesAnyBudget, seesEveryBudget } from "@/server/budgets";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { listMoneyTerms, type MoneyTerm } from "@/server/dues";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { ledgerHasEntries, listCategories, listLedger } from "@/server/ledger";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { getPreference } from "@/server/preferences";
import { copyableFields } from "@/server/reports";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { loadWhoOwes } from "@/server/who-owes";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { budgetChoices } from "../budgets/choices";
import { BudgetList } from "../budgets/list";
import { DuesAndFees } from "../dues-and-fees";
import { HeaderAction } from "../header-action";
import { TotalsShapes } from "../loading-shape";
import { Ledger } from "../ledger";
import { PeriodTitle } from "../period";
import { MoneyTabs, type MoneyTab } from "../tabs";
import { TotalsLayout, TotalsProvider, TotalsToggle } from "../totals";
import { WhoOwes } from "../who-owes";
import { NeedsJavaScript } from "../needs-javascript";

// Money, with the term in the title for every tab: Who owes what and Dues
// and fees for anyone with "Manage dues and fees", the Ledger for anyone with
// "Manage the ledger", and Budgets for them and anyone a budget reaches, each
// while its switch is on.
export const instant = false;

type Props = {
  searchParams: Promise<{
    term?: string;
    tab?: string;
    from?: string;
    to?: string;
    category?: string;
    sort?: string;
    page?: string;
    size?: string;
    show?: string;
  }>;
};

// Filters typed into the address that aren't a real day or a single category
// fall back to the term's dates and every category.
const dayOr = (value: unknown, fallback: string) =>
  z.iso.date().safeParse(value).data ?? fallback;

export default async function MoneyPage({ searchParams }: Props) {
  await requireFeature("dues");
  const access = await getRequestAccess();
  const db = getDb();
  const [duesOn, ledgerOn] = await Promise.all([
    isOn(db, "dues", access),
    isOn(db, "ledger", access),
  ]);
  const dues = Boolean(access && duesOn && can(access, "manage-dues-and-fees"));
  const keepsLedger = Boolean(
    access && ledgerOn && can(access, "manage-the-ledger"),
  );
  const budgets = Boolean(
    access && ledgerOn && (keepsLedger || (await seesAnyBudget(db, access))),
  );
  if (!access || (!dues && !keepsLedger && !budgets)) {
    return (
      <Page title="Money" width="list">
        <NoPermission />
      </Page>
    );
  }
  const [query, terms, today, settings] = await Promise.all([
    searchParams,
    listMoneyTerms(db),
    termForToday(db),
    getChapterSettings(db),
  ]);
  const { term: asked, tab: askedTab } = query;
  const term =
    terms.find((t) => t.slug === asked) ??
    terms.find((t) => t.id === today?.id) ??
    terms.at(-1);
  const allowed: MoneyTab[] = [
    ...(dues ? (["who-owes", "dues-and-fees"] as const) : []),
    ...(keepsLedger ? (["ledger"] as const) : []),
    ...(budgets ? (["budgets"] as const) : []),
  ];
  const tab: MoneyTab = allowed.find((t) => t === askedTab) ?? allowed[0]!;
  if (!term) {
    return (
      <Page title="Money" width="list">
        <p className="text-fg-muted">
          {access && can(access, "change-chapter-settings")
            ? "Add a term first, in Settings › Terms."
            : "There's no term yet. An admin adds one in Settings › Terms."}
        </p>
      </Page>
    );
  }
  const day = chapterToday(settings.timeZone);
  const href = (t: MoneyTerm) =>
    tab === "budgets"
      ? `/money/budgets?term=${t.slug}`
      : `/money?term=${t.slug}${tab === "who-owes" ? "" : `&tab=${tab}`}`;
  // Who owes what's counter shows on every tab, so its table loads with them.
  const owes = dues ? await loadWhoOwes(db, access, term.id) : null;
  const table = owes?.rows ?? [];
  const canCopyEmails =
    tab === "who-owes" &&
    table.length > 0 &&
    (
      await copyableFields(
        db,
        access,
        table.map((r) => r.memberId),
        ["email"],
      )
    ).length > 0;
  const owing = table.filter((r) => r.owedCents > 0).length;
  const tabs = [
    ...(dues
      ? [
          { value: "who-owes" as const, label: "Who owes what", count: owing },
          { value: "dues-and-fees" as const, label: "Dues and fees" },
        ]
      : []),
    ...(keepsLedger ? [{ value: "ledger" as const, label: "Ledger" }] : []),
    ...(budgets ? [{ value: "budgets" as const, label: "Budgets" }] : []),
  ];

  if (tab === "budgets") {
    const [list, all, choices] = await Promise.all([
      listBudgets(db, access, term.id),
      seesEveryBudget(db, access),
      keepsLedger ? budgetChoices(db, access) : null,
    ]);
    return (
      <Page
        title="Money"
        width="list"
        period={<PeriodTitle terms={terms} term={term} href={href} />}
        phoneActionsRow={keepsLedger}
        actions={
          choices && (
            <HeaderAction
              kind="budget"
              choices={choices}
              termId={term.id}
              today={day}
            />
          )
        }
      >
        <NeedsJavaScript />
        <MoneyTabs value={tab} tabs={tabs} />
        <BudgetList budgets={list} term={term.name} all={all} />
      </Page>
    );
  }

  if (tab === "ledger") {
    const from = dayOr(query.from, term.startsOn);
    const to = dayOr(query.to, term.endsOn);
    const category = z.string().catch("").parse(query.category);
    const sort = z.enum(LEDGER_SORTS).catch("date").parse(query.sort);
    const asked = readPaging(query);
    const read = ({ limit, offset }: Paging) =>
      listLedger(db, {
        from,
        to,
        category: category || undefined,
        sort,
        limit,
        offset,
      });
    // Add entry offers this term's budgets, whichever term is shown.
    const [first, categories, anyEntries, options] = await Promise.all([
      read(asked),
      listCategories(db),
      ledgerHasEntries(db),
      today ? listBudgets(db, access, today.id) : [],
    ]);
    const last = lastPage(asked, first.count);
    const paging = last ?? asked;
    const ledger = last ? await read(last) : first;
    const names = await loadMemberNames(db, [
      ...new Set(ledger.entries.flatMap((e) => e.recordedById ?? [])),
    ]);
    return (
      <Page
        title="Money"
        width="list"
        period={<PeriodTitle terms={terms} term={term} href={href} />}
        phoneActionsRow
        actions={
          <HeaderAction
            kind="entry"
            categories={categories}
            budgets={options}
            today={day}
          />
        }
      >
        <NeedsJavaScript />
        <MoneyTabs value={tab} tabs={tabs} />
        <Ledger
          view={{
            entries: ledger.entries.map((e) => ({
              ...e,
              recordedBy:
                (e.recordedById && names.get(e.recordedById)?.name) || "",
            })),
            count: ledger.count,
            inCents: ledger.inCents,
            outCents: ledger.outCents,
            netCents: ledger.netCents,
            from,
            to,
            category,
            sort,
            start: { from: term.startsOn, to: term.endsOn },
            anyEntries,
            offset: paging.offset,
            size: paging.size,
          }}
          categories={categories}
          budgets={options}
          canDownload={can(access, "download-csvs")}
          today={day}
        />
      </Page>
    );
  }

  const members = table.map((r) => ({
    id: r.memberId,
    name: r.name,
    firstName: r.firstName,
    initials: r.initials,
    detail: r.status ?? "",
    owedCents: r.accountOwedCents,
    charges: r.charges,
    storeOrder: r.storeOrder,
  }));
  const whoOwes = tab === "who-owes" ? owes : null;
  const page = (
    <Page
      title="Money"
      width="list"
      period={<PeriodTitle terms={terms} term={term} href={href} />}
      phoneActionsRow
      actions={
        <>
          <TotalsToggle />
          <HeaderAction
            kind={whoOwes ? "payment" : "fee"}
            members={members}
            today={day}
          />
        </>
      }
    >
      <NeedsJavaScript />
      <MoneyTabs value={tab} tabs={tabs} />
      {whoOwes ? (
        <WhoOwes
          rows={table}
          totals={whoOwes.totals}
          store={whoOwes.store}
          today={day}
          term={term}
          onlyTerm={whoOwes.onlyTerm}
          canDownload={can(access, "download-csvs")}
          canCopyEmails={canCopyEmails}
        />
      ) : (
        <Suspense key={term.id} fallback={<TabSkeleton />}>
          <DuesAndFees term={term} today={day} />
        </Suspense>
      )}
    </Page>
  );
  const choice = await getPreference(db, access, `${tab}-totals`);
  return (
    <TotalsProvider key={tab} tab={tab} hidden={choice === "hidden"}>
      {page}
    </TotalsProvider>
  );
}

function TabSkeleton() {
  return (
    <TotalsLayout boxes={<TotalsShapes />}>
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default"
      >
        <div className="h-12 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </TotalsLayout>
  );
}
