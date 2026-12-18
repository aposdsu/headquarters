import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { listInvitations } from "@/server/invitations";
import { can } from "@/server/permissions/check";
import { loadStatuses } from "@/server/members/roster";
import { now } from "@/server/clock";
import { NoPermission } from "../../settings/frame";
import { removedTabCount } from "../removed/count";
import { loadForRequest } from "./load";
import { OfficerTableView } from "./officer-table";

// Membership's Members tab: the officer table, where officers change member
// records one at a time or many at once.
export const instant = false;
export default async function ManageMembersPage() {
  await requireFeature("roster");
  const loaded = await loadForRequest();
  if (!loaded) {
    return (
      <Page title="Membership" width="full">
        <NoPermission />
      </Page>
    );
  }
  const { access, table } = loaded;
  const db = getDb();
  const invitationsOn = await isOn(db, "invitations", access);
  const invites = can(access, "invite-and-import-members") && invitationsOn;
  const [[invitations, statuses], removed] = await Promise.all([
    invites
      ? Promise.all([listInvitations(db), loadStatuses(db)])
      : ([null, []] as const),
    removedTabCount(db, access),
  ]);
  return (
    <OfficerTableView
      table={table}
      self={access.memberId}
      canEdit={
        can(access, "manage-the-roster") ||
        can(access, "change-a-members-status")
      }
      canUpdate={can(access, "manage-the-roster") && invitationsOn}
      canDownload={can(access, "download-csvs")}
      invitations={
        invitations && {
          waiting: invitations.filter((i) => i.state !== "accepted").length,
          statuses,
        }
      }
      removed={removed}
      now={now().getTime()}
    />
  );
}
