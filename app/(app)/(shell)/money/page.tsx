import { Suspense } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { listMoneyTerms, loadOwesTable, type MoneyTerm } from "@/server/dues";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { DuesAndFees } from "./dues-and-fees";
import { HeaderAction } from "./header-action";
import { PeriodTitle } from "./period";
import { MoneyTabs, type MoneyTab } from "./tabs";
import { WhoOwes } from "./who-owes";
import { NeedsJavaScript } from "./needs-javascript";

// Money: Who owes what and Dues and fees, for anyone with "Manage dues and
// fees", with the term in the title for every tab. The Ledger and Budgets
// tabs join when they're built.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string; tab?: string }> };

export default async function MoneyPage({ searchParams }: Props) {
  await requireFeature("dues");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-dues-and-fees")) {
    return (
      <Page title="Money" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [{ term: asked, tab: askedTab }, terms, today, settings] =
    await Promise.all([
      searchParams,
      listMoneyTerms(db),
      termForToday(db),
      getChapterSettings(db),
    ]);
  const term =
    terms.find((t) => t.slug === asked) ??
    terms.find((t) => t.id === today?.id) ??
    terms.at(-1);
  const tab: MoneyTab =
    askedTab === "dues-and-fees" ? "dues-and-fees" : "who-owes";
  if (!term) {
    return (
      <Page title="Money" width="list">
        {/* Placeholder copy, not yet worded by the designer. */}
        <p className="text-fg-muted">Add a term first, in Settings › Terms.</p>
      </Page>
    );
  }
  const rows = await loadOwesTable(db, term.id);
  const owing = rows.filter((r) => r.owedCents > 0).length;
  const members = rows.map((r) => ({
    id: r.memberId,
    name: r.name,
    firstName: r.firstName,
    initials: r.initials,
    detail: r.status ?? "",
    owedCents: r.owedCents,
  }));
  const day = chapterToday(settings.timeZone);
  const href = (t: MoneyTerm) =>
    `/money?term=${t.slug}${tab === "who-owes" ? "" : `&tab=${tab}`}`;

  return (
    <Page
      title="Money"
      width="list"
      period={<PeriodTitle terms={terms} term={term} href={href} />}
      phoneActionsRow
      actions={
        <HeaderAction
          kind={tab === "who-owes" ? "payment" : "fee"}
          members={members}
          today={day}
        />
      }
    >
      <NeedsJavaScript />
      <MoneyTabs
        value={tab}
        tabs={[
          { value: "who-owes", label: "Who owes what", count: owing },
          { value: "dues-and-fees", label: "Dues and fees" },
        ]}
      />
      {tab === "who-owes" ? (
        <WhoOwes rows={rows} today={day} />
      ) : (
        <Suspense key={term.id} fallback={<TabSkeleton />}>
          <DuesAndFees term={term} />
        </Suspense>
      )}
    </Page>
  );
}

function TabSkeleton() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[60, 45, 70, 50, 65]} />
    </div>
  );
}
