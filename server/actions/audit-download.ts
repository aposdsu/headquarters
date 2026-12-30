import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { allAuditEntries } from "../audit-log.ts";
import { auditCsvRows } from "../audit-rows.ts";
import { defineAction, Forbidden, NotFound } from "./define.ts";

/**
 * Every audit entry matching the page's search and filters as a CSV file,
 * not only the page shown. The download is itself in the log, since it takes
 * the chapter's history out of HQ.
 */
export const downloadAuditLog = defineAction({
  name: "audit-log.download",
  input: z
    .object({
      search: z.string().max(200).optional(),
      personId: z.string().max(64).optional(),
      verb: z.string().max(32).optional(),
      type: z.string().max(64).optional(),
      record: z.string().max(200).optional(),
      from: z.string().max(10).optional(),
      to: z.string().max(10).optional(),
      sort: z.string().max(16).optional(),
      dir: z.string().max(4).optional(),
    })
    .strict(),
  permission: "see-the-audit-log",
  feature: "audit-log",
  run: async ({ tx, actor, input }) => {
    const read = await allAuditEntries(tx, actor, input);
    if (!read.ok) {
      if (read.error === "forbidden") throw new Forbidden();
      throw new NotFound("The audit log");
    }
    const { timeZone } = await getChapterSettings(tx);
    return {
      fileName: `audit-log-${chapterToday(timeZone)}.csv`,
      csv: toCsv(auditCsvRows(read.data, timeZone)),
      count: read.data.length,
    };
  },
  audit: () => ({
    summary: "Downloaded the audit log",
    recordType: "report",
    recordId: "audit-log",
    recordName: "Audit log",
  }),
});
