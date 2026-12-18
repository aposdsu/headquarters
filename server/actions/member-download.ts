import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { memberFileRows } from "../members/member-file.ts";
import { canOpenOfficerTable, loadOfficerTable } from "../members/table.ts";
import { loadAccess } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";
import { defineAction, Forbidden } from "./define.ts";

/**
 * HQ's member list as a CSV file, with each member's HQ ID so the file can be
 * imported back. It holds only what the officer's own table would show, in
 * the order the page asks for. Every download is in the audit log, without
 * the details it holds.
 */
export const downloadMembers = defineAction({
  name: "members.download",
  input: z.object({
    /** The members matching the page's search and filters; all without it. */
    memberIds: z.array(z.uuid()).max(5000).optional(),
    /** The columns shown; the starting ones without it. */
    columns: z.array(z.string().max(64)).max(200).optional(),
  }),
  permission: "download-csvs",
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!canOpenOfficerTable(access)) throw new Forbidden();
    const viewer = await profileViewer(tx, access);
    const table = await loadOfficerTable(tx, access, viewer);
    const byId = new Map(table.members.map((m) => [m.id, m]));
    const members = input.memberIds
      ? input.memberIds.flatMap((id) => byId.get(id) ?? [])
      : table.members;
    const { timeZone } = await getChapterSettings(tx);
    return {
      fileName: `members-${chapterToday(timeZone)}.csv`,
      csv: toCsv(memberFileRows(table.columns, members, input.columns)),
    };
  },
  audit: () => ({
    summary: "Downloaded the member list",
    recordType: "report",
    recordId: "member-list",
    recordName: "Member list",
  }),
});
