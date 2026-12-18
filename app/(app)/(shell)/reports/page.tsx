import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../settings/frame";
import { ReadyMade } from "./ready-made";

// Reports: the ready-made reports, and the way to the custom ones. The report
// card joins when it's built.
export const instant = false;

export default async function ReportsPage() {
  await requireFeature("reports");
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title="Reports" width="list">
        <NoPermission />
      </Page>
    );
  }
  return (
    <Page title="Reports" width="list">
      <ReadyMade custom={await isOn(getDb(), "report-builder", access)} />
    </Page>
  );
}
