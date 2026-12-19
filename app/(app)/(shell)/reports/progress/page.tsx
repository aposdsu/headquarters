import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { viewProgressReport } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { listMoneyTerms } from "@/server/dues";
import { requireFeature } from "@/server/features/page";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { chapterTypes } from "@/server/requirements";
import { copyableFields } from "@/server/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { termForToday } from "@/server/terms";
import { NoPermission } from "../../settings/frame";
import { ReportsTabs } from "../tabs";
import { ProgressView } from "./progress-view";

// Member progress: every member who owes a requirement this term, against
// every requirement, for those who open Reports. The term is in the address
// (?term=spring-2027).
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function MemberProgressPage({ searchParams }: Props) {
  await requireFeature("reports");
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title="Reports" width="full">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [{ term: asked }, terms, today] = await Promise.all([
    searchParams,
    listMoneyTerms(db),
    termForToday(db),
  ]);
  const term =
    terms.find((t) => t.slug === asked) ??
    terms.find((t) => t.id === today?.id) ??
    terms.at(-1);
  if (!term) {
    return (
      <Page title="Reports" width="full">
        {/* Placeholder copy, not yet worded by the designer. */}
        <p className="text-fg-muted">Add a term first, in Settings › Terms.</p>
      </Page>
    );
  }
  const result = await viewProgressReport(db, await getRequestActor(), {
    termId: term.id,
  });
  if (!result.ok) notFound();
  const [copyable, types] = await Promise.all([
    copyableFields(
      db,
      access,
      result.data.members.map((m) => m.memberId),
      ["email", "phone"],
    ),
    chapterTypes(db),
  ]);
  return (
    <ProgressView
      tabs={
        <ReportsTabs
          current="progress"
          builder={await isOn(db, "report-builder", access)}
        />
      }
      report={result.data}
      terms={terms}
      term={term}
      copyable={copyable}
      canDownload={can(access, "download-csvs")}
      types={types.map((t) => ({ id: t.id, name: t.name }))}
    />
  );
}
