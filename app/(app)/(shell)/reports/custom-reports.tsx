import { Plus } from "lucide-react";
import Link from "next/link";
import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { seesProfilesToFix } from "@/server/missing-fields";
import { can } from "@/server/permissions/check";
import { listSavedReports, seesMoney } from "@/server/report-builder";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../settings/frame";
import { SavedReports } from "./custom/saved-reports";
import { ReadyMade } from "./ready-made";
import { ReportsTabs } from "./tabs";

/**
 * The Custom reports tab: the ready-made reports, and while the report builder
 * is on, the saved ones and the way to build another. They aren't about one
 * term, but the tabs keep the one in the address for when they're left.
 */
export async function CustomReports({ term }: { term?: string }) {
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title="Reports" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [builder, money] = await Promise.all([
    isOn(db, "report-builder", access),
    seesMoney(db, access),
  ]);
  const saved = builder ? await listSavedReports(db, access) : null;
  return (
    <Page
      title="Reports"
      width="list"
      actions={
        builder && (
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
        )
      }
    >
      <ReportsTabs
        current="custom"
        builder={builder}
        profiles={seesProfilesToFix(access)}
        term={term}
      />
      <div className="flex flex-col gap-4">
        <ReadyMade builder={builder} money={money} />
        {saved && (
          // Someone else's filter values stay on the server: they may be on a
          // column this viewer can't see, and only the saver shares it again.
          <SavedReports
            reports={saved.map((r) =>
              r.mine ? r : { ...r, columns: [], filters: { rows: [] } },
            )}
          />
        )}
      </div>
    </Page>
  );
}
