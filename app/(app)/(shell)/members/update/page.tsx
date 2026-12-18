import { Page } from "@/app/(app)/_shell/page-frame";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { UpdateFlow } from "./update-flow";

// Update members from HQ's list: the steps that read an edited copy of HQ's
// member list back and update the members it finds by their HQ ID.
export const instant = false;
export default async function UpdateMembersPage() {
  await requireFeature("invitations");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-the-roster")) {
    return (
      <Page title="Update members from HQ's list" width="list">
        <NoPermission />
      </Page>
    );
  }
  return <UpdateFlow canDownload={can(access, "download-csvs")} />;
}
