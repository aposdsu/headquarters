import { z } from "zod";
import { Page } from "@/app/(app)/_shell/page-frame";
import { slugOf, type AttendanceReport } from "@/lib/attendance";
import { viewAttendance } from "@/server/actions/reports";
import { createErrorClient } from "@/server/errors";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { logError } from "@/server/log";
import { can } from "@/server/permissions/check";
import { listReportRequirements } from "@/server/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { getTerm, termForToday } from "@/server/terms";
import { NoPermission } from "../../settings/frame";
import { AttendanceView, type RequirementChoice } from "./view";

// Attendance across events: every member against every closed event between
// two days, this term's to start. The filters are in the address.
export const instant = false;

type Props = {
  searchParams: Promise<{
    from?: string;
    to?: string;
    requirement?: string;
    sort?: string;
  }>;
};

export default async function AttendancePage({ searchParams }: Props) {
  await requireFeature("reports");
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title="Attendance across events" width="full">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [query, settings, current, all] = await Promise.all([
    searchParams,
    getChapterSettings(db),
    termForToday(db),
    listReportRequirements(db),
  ]);
  const today = chapterToday(settings.timeZone);
  const term = current && (await getTerm(db, current.id));
  const start = {
    from: term?.startsOn ?? today,
    to: term?.endsOn ?? today,
  };
  // Two requirements with one name keep their own addresses.
  const requirements: RequirementChoice[] = all.map((r) => ({
    ...r,
    slug:
      all.filter((o) => slugOf(o.name) === slugOf(r.name)).length > 1
        ? r.id
        : slugOf(r.name),
  }));
  const chosen = requirements.find((r) => r.slug === query.requirement);
  // A day that isn't one, or dates the wrong way round, give the term's.
  const day = (value: unknown, fallback: string) =>
    z.iso.date().safeParse(value).data ?? fallback;
  let from = day(query.from, start.from);
  let to = day(query.to, start.to);
  if (to < from) ({ from, to } = start);

  // A report that can't be read keeps the filters on screen. It's caught
  // here, so it's also reported from here.
  let failed = false;
  let report: AttendanceReport = { events: [], rows: [] };
  try {
    const result = await viewAttendance(db, await getRequestActor(), {
      from,
      to,
      requirementId: chosen?.id,
    });
    if (result.ok) report = result.data;
    else failed = true;
  } catch (error) {
    logError("The attendance report couldn't load", error);
    createErrorClient(process.env).captureException(error);
    failed = true;
  }
  return (
    <AttendanceView
      report={report}
      filters={{ from, to, requirement: chosen?.slug ?? "" }}
      start={start}
      requirements={requirements}
      today={today}
      canDownload={can(access, "download-csvs")}
      sortedBy={query.sort === "attended" ? "attended" : "member"}
      failed={failed}
    />
  );
}
