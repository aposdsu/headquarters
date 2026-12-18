import { Plus } from "lucide-react";
import Link from "next/link";
import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { listSavedReports, seesMoney } from "@/server/report-builder";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { ReadyMade } from "../ready-made";
import { SavedReports } from "./saved-reports";

// Custom reports: the ready-made reports and the saved ones.
export const instant = false;

export default async function CustomReportsPage() {
  await requireFeature("reports");
  await requireFeature("report-builder");
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title="Custom reports" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [reports, money] = await Promise.all([
    listSavedReports(db, access),
    seesMoney(db, access),
  ]);
  return (
    <Page
      title="Custom reports"
      width="list"
      actions={
        <Link
          href="/reports/new"
          className={buttonClass(
            "primary",
            "control",
            "max-md:size-10 max-md:p-0",
          )}
        >
          <Plus aria-hidden />
          <span className="max-md:sr-only">New report</span>
        </Link>
      }
    >
      <div className="flex flex-col gap-4">
        <ReadyMade money={money} />
        <SavedReports reports={reports} />
      </div>
    </Page>
  );
}
