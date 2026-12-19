import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import {
  DEFAULT_COLUMNS,
  offered,
  READY_MADE,
  SUBJECTS,
  type Definition,
  type ReadyMadeKey,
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

/** The report view, for a new report, a ready-made one or a saved one. */
export async function ReportView({
  id,
  ready,
}: {
  id?: string;
  ready?: ReadyMadeKey;
}) {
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
  const made = ready ? READY_MADE[ready] : undefined;
  let definition: Definition = saved
    ? {
        subject: saved.subject,
        term: saved.term,
        columns: saved.columns,
        filters: saved.filters,
        view: saved.view,
        chart: saved.chart,
      }
    : {
        subject: made?.subject ?? "members",
        term: "current",
        columns: made?.columns ?? DEFAULT_COLUMNS.members,
        filters: { rows: made?.filters ?? [] },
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
  // A ready-made report is what this viewer may see of it, with nothing to
  // say was left out.
  if (made) {
    if (made.subject === "money" && !money) notFound();
    definition = offered(definition, data);
    if (made.columns.length === 0) {
      definition.columns = data.columns.map((c) => c.key);
    }
  }
  return (
    <Builder
      // Another report starts afresh.
      key={saved?.id ?? ready ?? "new"}
      readyName={made?.name}
      // Field by field: the stored columns and filters stay on the server.
      saved={
        saved
          ? {
              id: saved.id,
              name: saved.name,
              shared: saved.shared,
              mine: saved.mine,
              canChange: saved.canChange,
              ownerName: saved.ownerName,
              savedOn: saved.savedOn,
            }
          : null
      }
      // Only what the viewer may see reaches the browser: a filter on a hidden
      // column would carry its saver's typed value.
      initial={offered(definition, data)}
      leftOut={
        definition.columns.length - offered(definition, data).columns.length
      }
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
