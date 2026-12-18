import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import {
  DEFAULT_COLUMNS,
  SUBJECTS,
  type Definition,
} from "@/lib/report-builder";
import { shortDate } from "@/lib/term-dates";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { listMoneyTerms } from "@/server/dues";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import {
  listSavedReports,
  reportData,
  seesMoney,
} from "@/server/report-builder";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { NoPermission } from "../../settings/frame";
import { Builder } from "./builder";

/** The report view, for a new report or a saved one. */
export async function ReportView({ id }: { id?: string }) {
  await requireFeature("reports");
  await requireFeature("report-builder");
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title={id ? "Report" : "New report"} width="full">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const saved = id ? (await listSavedReports(db, access, id))[0] : undefined;
  // Someone else's private report is the same as no report.
  if (id && !saved) notFound();
  const definition: Definition = saved
    ? {
        subject: saved.subject,
        term: saved.term,
        columns: saved.columns,
        filters: saved.filters,
        view: saved.view,
      }
    : {
        subject: "members",
        term: "current",
        columns: DEFAULT_COLUMNS.members,
        filters: { rows: [] },
        view: "table",
      };
  const [data, terms, current, money, { timeZone }] = await Promise.all([
    reportData(db, access, definition.subject, definition.term),
    listMoneyTerms(db),
    termForToday(db),
    seesMoney(db, access),
    getChapterSettings(db),
  ]);
  const thisTerm = terms.find((t) => t.id === current?.id);
  return (
    <Builder
      // Another report starts afresh.
      key={saved?.id ?? "new"}
      saved={saved ?? null}
      initial={definition}
      initialData={data}
      subjects={SUBJECTS.filter((s) => s !== "money" || money)}
      terms={[
        { value: "current", label: thisTerm?.name ?? "This term" },
        ...terms
          .filter((t) =>
            // Earlier terms, and whichever one a saved report names.
            t.id === definition.term
              ? true
              : thisTerm !== undefined && t.startsOn < thisTerm.startsOn,
          )
          .reverse()
          .map((t) => ({ value: t.id, label: t.name })),
      ]}
      today={shortDate(chapterToday(timeZone)).replace(/, \d{4}$/, "")}
      now={now().getTime()}
      canDownload={can(access, "download-csvs")}
    />
  );
}
