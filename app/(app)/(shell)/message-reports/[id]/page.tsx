import { Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { openReport } from "@/server/actions/message-reports";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { handlesReports } from "@/server/messages/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { EmptyBox } from "../../blog/empty-box";
import { showReport } from "../show";
import { Report } from "./report";

// One report. Opening it is recorded in the audit log each time, so nothing
// links here without `prefetch={false}`.
export const instant = false;

export default async function MessageReportPage({
  params,
}: PageProps<"/message-reports/[id]">) {
  await requireFeature("messages");
  const access = await getRequestAccess();
  if (!access || !handlesReports(access)) notFound();
  const { id } = await params;
  const db = getDb();
  const report = await openReport(db, await getRequestActor(), {
    reportId: id,
  });
  // One about whoever is looking answers the same as one that isn't there.
  if (!report.ok) return <Gone />;
  const { timeZone } = await getChapterSettings(db);
  return <Report first={showReport(report.data, timeZone)} />;
}

function Gone() {
  return (
    <Page title="Message report" width="list">
      <EmptyBox icon={Search} title="This report doesn't exist or was deleted.">
        <Link href="/message-reports" className={buttonClass()}>
          Back to Message reports
        </Link>
      </EmptyBox>
    </Page>
  );
}
