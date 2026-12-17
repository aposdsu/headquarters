import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { loadMemberDetails } from "../members/details.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";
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
