import { z } from "zod";
import { attendanceTotals, MARK_WORDS, outOf } from "../../lib/attendance.ts";
import { shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { loadMemberDetails } from "../members/details.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";
import { attendanceReport, listReportRequirements } from "../reports.ts";
import { defineAction, defineRead, Forbidden } from "./define.ts";

/**
 * The Member details report: every member with the fields the signed-in
 * member may see. Reading it is for those who open Reports.
 */
export const viewMemberDetails = defineRead({
  input: z.object({}),
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor }) =>
    loadMemberDetails(
      db,
      await profileViewer(db, await loadAccess(db, actor.memberId)),
    ),
});

/**
 * The report as a CSV file. Downloading is its own permission on top of
 * seeing the report, and every download is in the audit log (without the
 * details it holds).
 */
export const downloadMemberDetails = defineAction({
  name: "reports.download-member-details",
  input: z.object({}),
  permission: "download-csvs",
  feature: "reports",
  run: async ({ tx, actor }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "view-reports")) throw new Forbidden();
    const [details, { timeZone }] = await Promise.all([
      loadMemberDetails(tx, await profileViewer(tx, access)),
      getChapterSettings(tx),
    ]);
    return {
      fileName: `members-${chapterToday(timeZone)}.csv`,
      csv: toCsv([details.columns, ...details.rows.map((r) => r.cells)]),
    };
  },
  audit: () => ({
    summary: "Downloaded the member details report",
    recordType: "report",
    recordId: "member-details",
    recordName: "Member details",
  }),
});

const attendanceInput = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    requirementId: z.uuid().optional(),
  })
  .refine((v) => v.to >= v.from, {
    path: ["to"],
    message: "Choose a To date on or after the From date.",
  });

/** Members against closed events, for those who open Reports. */
export const viewAttendance = defineRead({
  input: attendanceInput,
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor, input }) =>
    attendanceReport(db, await loadAccess(db, actor.memberId), input),
});

/** The attendance report as a CSV file of what the screen shows. */
export const downloadAttendance = defineAction({
  name: "reports.download-attendance",
  input: attendanceInput,
  permission: "download-csvs",
  feature: "reports",
  run: async ({ tx, actor, input }) => {
    const report = await attendanceReport(
      tx,
      await loadAccess(tx, actor.memberId),
      input,
    );
    const requirement = input.requirementId
      ? (await listReportRequirements(tx)).find(
          (r) => r.id === input.requirementId,
        )
      : undefined;
    const totals = attendanceTotals(report);
    const slug = requirement?.name.trim().toLowerCase().replace(/\W+/g, "-");
    return {
      fileName: `attendance-${slug ? `${slug}-` : ""}${input.from}-to-${input.to}.csv`,
      csv: toCsv([
        [
          "Member",
          "Attended",
          ...report.events.map((e) => `${e.title}, ${shortDate(e.day)}`),
        ],
        ...report.rows.map((row) => [
          row.name,
          outOf(row.attended, row.expected),
          ...report.events.map((e) => {
            const mark = row.marks[e.id];
            return mark ? MARK_WORDS[mark] : "";
          }),
        ]),
        ["Total", totals.all, ...totals.events],
      ]),
    };
  },
  audit: () => ({
    summary: "Downloaded the attendance across events report",
    recordType: "report",
    recordId: "attendance",
    recordName: "Attendance across events",
  }),
});
