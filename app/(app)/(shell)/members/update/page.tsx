import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { UpdateFlow } from "./update-flow";

// Update members from the member list: the steps that turn an edited copy of the
// member list back into changes to the members HQ already has.
export const instant = false;
export default async function UpdateMembersPage() {
  await requireFeature("roster");
  await requireFeature("invitations");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-the-roster")) {
    return (
      <Page title="Update members from the member list" width="list">
        <NoPermission />
      </Page>
    );
  }
  return (
    <UpdateFlow
      canDownload={can(access, "download-csvs")}
      canChangeZone={
        can(access, "change-chapter-settings") &&
        (await isOn(getDb(), "chapter-setup", access))
      }
    />
  );
}
