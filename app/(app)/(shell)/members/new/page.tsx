import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadStatuses } from "@/server/members/roster";
import { termForToday } from "@/server/terms";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { AddMemberForm } from "./add-form";

// Add member: an officer who manages the roster adds someone by hand, with
// an email if they have one, and their status this term. DESIGN.md has no
// screen for it yet, so it follows Page patterns › 4. Form page.
export const instant = false;
export default async function AddMemberPage() {
  await requireFeature("roster");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-the-roster")) {
    return (
      <Page title="Add member" width="form">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [statuses, term] = await Promise.all([
    loadStatuses(db),
    termForToday(db),
  ]);
  return (
    <Page title="Add member" width="form">
      <AddMemberForm statuses={statuses} term={term?.name ?? null} />
    </Page>
  );
}
