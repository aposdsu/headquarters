import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { canOpenOfficerTable } from "@/server/members/table";
import { loadStatuses } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { ImportFlow } from "./import-flow";

// Import a spreadsheet: the steps that turn a CSV of people into records and
// invitations. Everyone imported starts with the first account type, as
// Invite someone does. An APOonline export, while its switch is on, gives each
// of its account types the one the officer matches to it instead.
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
  const db = getDb();
  const [types, apoonline, chapterSetup, roster] = await Promise.all([
    loadStatuses(db),
    isOn(db, "apoonline-import", access),
    isOn(db, "chapter-setup", access),
    isOn(db, "roster", access),
  ]);
  return (
    <ImportFlow
      accountTypeId={types[0]?.id ?? null}
      accountTypes={types.map((t) => ({ id: t.id, name: t.name }))}
      apoonline={apoonline}
      canChangeZone={chapterSetup && can(access, "change-chapter-settings")}
      canOpenMembers={roster && canOpenOfficerTable(access)}
    />
  );
}
