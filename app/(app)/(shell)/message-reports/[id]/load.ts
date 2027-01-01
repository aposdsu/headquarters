import { openReport } from "@/server/actions/message-reports";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { handlesReports } from "@/server/messages/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { showReport, type ShownReport } from "../show";

/**
 * Opens one report, for its page and for the details panel beside
 * Notifications. Null for someone who doesn't handle reports; "gone" for one
 * that isn't there or is about whoever is looking. Opening it is recorded in
 * the audit log.
 */
export async function loadReport(
  id: string,
): Promise<ShownReport | "gone" | null> {
  await requireFeature("messages");
  const access = await getRequestAccess();
  if (!access || !handlesReports(access)) return null;
  const db = getDb();
  const report = await openReport(db, await getRequestActor(), {
    reportId: id,
  });
  if (!report.ok) return "gone";
  const { timeZone } = await getChapterSettings(db);
  return showReport(report.data, timeZone);
}
