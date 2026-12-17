import { notFound } from "next/navigation";
import { announcementForEditing } from "@/server/announcements";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { AnnouncementForm } from "../announcement-form";
import { loadFormData } from "../form-data";

// Edit announcement: the form, filled in.
export const instant = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EditAnnouncementPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("announcements");
  const access = await getRequestAccess();
  if (!access || !can(access, "post-announcements")) {
    return (
      <Page title="Edit announcement" width="form">
        <NoPermission />
      </Page>
    );
  }
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const db = getDb();
  const [draft, data] = await Promise.all([
    announcementForEditing(db, { memberId: access.memberId }, id),
    loadFormData(db, access),
  ]);
  if (!draft) notFound();
  return <AnnouncementForm data={data} draft={draft} />;
}
