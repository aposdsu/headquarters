import { and, eq, gte, isNull, sql, type SQL } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  admins,
  auditLog,
  groups,
  members,
  messageReports,
  positionHolders,
  positions,
  terms,
} from "../db/schema.ts";
import { loadAccess, type Access } from "../permissions/check.ts";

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

/** Everyone in the chapter who may handle reports today. */
export async function whoHandlesReports(db: Database): Promise<string[]> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const here = isNull(members.removedAt);
  const adminRows = await db
    .select({ id: admins.memberId })
    .from(admins)
    .innerJoin(members, and(eq(members.id, admins.memberId), here));
  // Next term's holders too: one whose hand-over has finished holds it today.
  const holders = await db
    .selectDistinct({ id: positionHolders.memberId })
    .from(positionHolders)
    .innerJoin(members, and(eq(members.id, positionHolders.memberId), here))
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(groups, eq(groups.id, positions.groupId))
    .innerJoin(terms, eq(terms.id, positionHolders.termId))
    .where(and(groups.isExecutiveBoard, gte(terms.endsOn, today)));
  const officers: string[] = [];
  for (const id of new Set([...adminRows, ...holders].map((r) => r.id))) {
    // What opening a report asks, so the two never disagree.
    if (handlesReports(await loadAccess(db, id))) officers.push(id);
  }
  return officers;
}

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
