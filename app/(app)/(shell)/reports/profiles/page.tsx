import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { viewProfilesToFix } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { seesProfilesToFix } from "@/server/missing-fields";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { ReportsTabs } from "../tabs";
import { download } from "./actions";
import { ProfilesView } from "./profiles-view";

// Profiles: whose profile is missing a field the chapter asks for, and whose
// email bounces, as they stand today. They aren't about one term, but the tabs
// keep the one in the address for when they're left.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function ProfilesPage({ searchParams }: Props) {
  await requireFeature("reports");
  const access = await getRequestAccess();
  if (!access || !seesProfilesToFix(access)) {
    return (
      <Page title="Reports" width="full">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [{ term }, result, builder, roster] = await Promise.all([
    searchParams,
    getRequestActor().then((actor) => viewProfilesToFix(db, actor, {})),
    isOn(db, "report-builder", access),
    isOn(db, "roster", access),
  ]);
  if (!result.ok) notFound();
  return (
    <Page
      title="Reports"
      width="full"
      actions={
        can(access, "download-csvs") && (
          <DownloadCsvButton download={download} />
        )
      }
    >
      <ReportsTabs current="profiles" builder={builder} profiles term={term} />
      <ProfilesView
        {...result.data}
        // Membership opens for others too, but only they can change a field or
        // an address there.
        canFix={roster && can(access, "manage-the-roster")}
      />
    </Page>
  );
}
