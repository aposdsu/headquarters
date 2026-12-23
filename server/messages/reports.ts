import { sql, type SQL } from "drizzle-orm";
import { auditLog, messageReports } from "../db/schema.ts";
import type { Access } from "../permissions/check.ts";

// Who a report is about, and who may handle one: the executive board and
// admins, and never someone it's about. To them, as to everyone else, that
// report doesn't exist.

export type Report = typeof messageReports.$inferSelect;

/** The audit log's record type for what's done with a report. */
export const REPORT_RECORD = "message-report";

/** How long a report is kept, whatever becomes of it. */
export const KEEP_MONTHS = 12;

/** That's who someone is, not a permission anyone can be given. */
export const handlesReports = (
  access: Pick<Access, "isAdmin" | "onExecutiveBoard">,
) => access.isAdmin || access.onExecutiveBoard;

/** Who a report is about: who wrote the message, or everyone who set one of the group's details. */
export const aboutOf = (
  report: Pick<Report, "reportedMemberId" | "groupDetails">,
): string[] => {
  const ids = [
    report.reportedMemberId,
    ...Object.values(report.groupDetails ?? {}).map((d) => d.memberId),
  ];
  return [...new Set(ids.flatMap((id) => id ?? []))];
};

/** `aboutOf` for one member, in a query. */
export const isAbout = (memberId: string): SQL =>
  sql`(${messageReports.reportedMemberId} is not distinct from ${memberId}::uuid or exists (select 1 from jsonb_each(coalesce(${messageReports.groupDetails}, '{}'::jsonb)) as detail where detail.value->>'memberId' = ${memberId}))`;

/**
 * Leaves out of the audit log what was done with reports about this member, so
 * it can't tell them there was one. Once a report is deleted nothing says who
 * it was about, so its entries are left out for everyone.
 */
export const notOnReportsAbout = (memberId: string): SQL =>
  sql`(${auditLog.recordType} <> ${REPORT_RECORD} or exists (select 1 from ${messageReports} where ${messageReports.id}::text = ${auditLog.recordId} and not ${isAbout(memberId)}))`;

/** The id of the message a report is about: the last one of its copy. */
export const reportedMessageId = sql<string>`${messageReports.messages}->-1->>'id'`;
