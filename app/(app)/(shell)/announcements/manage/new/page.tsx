import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { AnnouncementForm } from "../announcement-form";
import { loadFormData } from "../form-data";

// New announcement: the form, empty.
export const instant = false;

export default async function NewAnnouncementPage() {
  await requireFeature("announcements");
  const access = await getRequestAccess();
  if (!access || !can(access, "post-announcements")) {
    return (
      <Page title="New announcement" width="form">
        <NoPermission />
      </Page>
    );
  }
  return <AnnouncementForm data={await loadFormData(getDb(), access)} />;
}
