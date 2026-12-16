import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { NoPermission } from "../../../settings/frame";
import { loadForRequest } from "../load";
import { EditMember } from "./edit-member";

// One member's editable columns as a form, for phones, which don't edit
// inside the table.
export const instant = false;
export default async function EditDetailsPage({
  params,
}: PageProps<"/members/manage/[id]">) {
  await requireFeature("roster");
  const { id } = await params;
  const loaded = await loadForRequest();
  if (
    !loaded ||
    !(
      can(loaded.access, "manage-the-roster") ||
      can(loaded.access, "change-a-members-status")
    )
  ) {
    return (
      <Page title="Membership" width="form">
        <NoPermission />
      </Page>
    );
  }
  const member = loaded.table.members.find((m) => m.id === id);
  if (!member) notFound();
  return (
    <EditMember
      member={member}
      columns={loaded.table.columns.filter(
        (c) => c.editable && (c.id !== "email" || member.emailEditable),
      )}
    />
  );
}
