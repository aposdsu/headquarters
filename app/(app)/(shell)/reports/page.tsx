import Link from "next/link";
import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { whosBehind } from "@/lib/whos-behind";
import { viewProgressReport } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { copyableFields } from "@/server/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { PeriodTitle } from "../money/period";
import { CustomReports } from "./custom-reports";
import { ReportsTabs } from "./tabs";
import { reportTerm } from "./term";
import { WhosBehind } from "./whos-behind";

// Reports opens on Overview, the chapter's report card: Who's behind so far.
// Without the report builder, Custom reports has no address of its own, so
// Reports is that. The term is in the address (?term=spring-2027).
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function ReportsPage({ searchParams }: Props) {
  await requireFeature("reports");
  const { term: asked } = await searchParams;
  const access = await getRequestAccess();
  const db = getDb();
  if (
    !access ||
    !can(access, "view-reports") ||
    !(await isOn(db, "report-builder", access))
  ) {
    return <CustomReports term={asked} />;
  }
  const { terms, term } = await reportTerm(db, asked);
  const tabs = <ReportsTabs current="overview" builder term={asked} />;
  if (!term) {
    return (
      <Page title="Reports" width="list">
        {tabs}
        {/* Placeholder copy, not yet worded by the designer. */}
        <p className="text-fg-muted">Add a term first, in Settings › Terms.</p>
      </Page>
    );
  }
  const result = await viewProgressReport(db, await getRequestActor(), {
    termId: term.id,
  });
  if (!result.ok) notFound();
  const rows = whosBehind(result.data);
  const copyable = await copyableFields(
    db,
    access,
    rows.map((r) => r.memberId),
    ["email", "phone"],
  );
  return (
    <Page
      title="Reports"
      width="list"
      period={
        <PeriodTitle
          terms={terms}
          term={term}
          href={(t) => `/reports?term=${t.slug}`}
        />
      }
    >
      {tabs}
      {result.data.requirements.length === 0 ? (
        <section className="rounded-md border border-border-default px-4 py-6 text-center">
          <h2 className={TYPE.sectionTitle}>No requirements yet</h2>
          <p className="text-fg-muted">
            Each requirement shows here with how the chapter is doing.
          </p>
          {can(access, "set-requirements") && (
            <Link
              href="/requirements"
              className={buttonClass("default", "control", "mt-3")}
            >
              Set requirements
            </Link>
          )}
        </section>
      ) : (
        <WhosBehind rows={rows} term={term} copyable={copyable} />
      )}
    </Page>
  );
}
