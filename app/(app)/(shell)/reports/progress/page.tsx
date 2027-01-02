import { isUuid } from "@/lib/uuid";
import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { viewProgressReport } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { isOn } from "@/server/features/check";
import { seesProfilesToFix } from "@/server/missing-fields";
import { can } from "@/server/permissions/check";
import { chapterTypes } from "@/server/requirements";
import { copyableFields } from "@/server/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { ReportsTabs } from "../tabs";
import { noTerm } from "../no-term";
import { reportTerm } from "../term";
import { StartDayNote } from "../../requirements/start-day-note";
import { ProgressView } from "./progress-view";

// Member progress: every member who owes a requirement this term, against
// every requirement, for those who open Reports. The term is in the address
// (?term=spring-2027), show=behind opens it on the members
// behind, and sort={requirement} opens it on the ones with least done of it.
export const instant = false;

type Props = {
  searchParams: Promise<{ term?: string; show?: string; sort?: string }>;
};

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
  const { term: asked, show: askedShow, sort: askedSort } = await searchParams;
  const { terms, term } = await reportTerm(db, asked);
  const show = askedShow === "behind" ? "behind" : "everyone";
  const sortBy = isUuid(askedSort ?? "") ? askedSort : undefined;
  if (!term) {
    return (
      <Page title="Reports" width="full">
        <p className="text-fg-muted">{noTerm(access)}</p>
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
      // A link from Overview opens it afresh; another term keeps the search,
      // the filters and the sort.
      key={`${show}:${sortBy ?? ""}`}
      sortBy={sortBy}
      onBehind={show === "behind"}
      maySet={can(access, "set-requirements")}
      tabs={
        <ReportsTabs
          current="progress"
          term={asked}
          profiles={seesProfilesToFix(access)}
          builder={await isOn(db, "report-builder", access)}
        />
      }
      note={<StartDayNote termId={term.id} className="mb-4" />}
      report={result.data}
      terms={terms}
      term={term}
      copyable={copyable}
      canDownload={can(access, "download-csvs")}
      types={types.map((t) => ({ id: t.id, name: t.name }))}
    />
  );
}
