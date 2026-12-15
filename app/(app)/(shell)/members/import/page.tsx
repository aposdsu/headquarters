import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadStatuses } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { ImportFlow } from "./import-flow";

// Import a spreadsheet: the steps that turn a CSV of people into records and
// invitations. Everyone imported starts with the first account type, as
// Invite someone does.
export const instant = false;
export default async function ImportPage() {
  await requireFeature("invitations");
  const access = await getRequestAccess();
  if (!access || !can(access, "invite-and-import-members")) {
    return (
      <Page title="Import a spreadsheet" width="list">
        <NoPermission />
      </Page>
    );
  }
  const [first] = await loadStatuses(getDb());
  return <ImportFlow accountTypeId={first?.id ?? null} />;
}
