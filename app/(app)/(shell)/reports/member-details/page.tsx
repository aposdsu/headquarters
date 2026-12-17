import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { viewMemberDetails } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { MemberDetailsView } from "./member-details-view";

// The Member details report: every member with the details the signed-in
// member may see. What they may not see is never read into the page.
export const instant = false;

export default async function MemberDetailsPage() {
  await requireFeature("reports");
  const result = await viewMemberDetails(getDb(), await getRequestActor(), {});
  if (!result.ok) {
    if (result.error === "forbidden") {
      return (
        <Page title="Member details" width="full">
          <NoPermission />
        </Page>
      );
    }
    notFound();
  }
  const access = await getRequestAccess();
  return (
    <MemberDetailsView
      columns={result.data.columns}
      rows={result.data.rows}
      canDownload={!!access && can(access, "download-csvs")}
    />
  );
}
