import { Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Page } from "../../../_shell/page-frame";
import { EmptyBox } from "../../blog/empty-box";
import { loadReport } from "./load";
import { Report } from "./report";

// One report. Opening it is recorded in the audit log each time, so nothing
// links here without `prefetch={false}`. Notifications opens the same report
// in a panel beside the list on tablet and desktop.
export const instant = false;

export default async function MessageReportPage({
  params,
}: PageProps<"/message-reports/[id]">) {
  const { id } = await params;
  const report = await loadReport(id);
  if (!report) notFound();
  // One about whoever is looking answers the same as one that isn't there.
  if (report === "gone") return <Gone />;
  return <Report first={report} />;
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
