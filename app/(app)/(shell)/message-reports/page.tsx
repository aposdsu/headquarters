import { notFound } from "next/navigation";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listReports } from "@/server/message-reports";
import { getRequestActor } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { ReportsList } from "./list";
import { showOff, showRow } from "./show";

// Messages and groups members reported, and whose sending is off, for the
// executive board and admins. Nobody finds a report about themselves here, or
// that their own sending is off.
export const instant = false;

export default async function MessageReportsPage() {
  await requireFeature("messages");
  const db = getDb();
  const [reports, { timeZone }] = await Promise.all([
    listReports(db, await getRequestActor(), {}),
    getChapterSettings(db),
  ]);
  if (!reports.ok) notFound();
  const { open, closed, sendingOff } = reports.data;
  return (
    <Page title="Message reports" width="list">
      <ReportsList
        open={open.map((row) => showRow(row, timeZone))}
        closed={closed.map((row) => showRow(row, timeZone))}
        off={sendingOff.map((row) => showOff(row, timeZone))}
      />
    </Page>
  );
}
