import { Page } from "@/app/(app)/_shell/page-frame";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { listInvitations } from "@/server/invitations";
import {
  countMembers,
  listRemoved,
  lostStatuses,
} from "@/server/members/removal";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { seesRemoved } from "./count";
import { RemovedView } from "./removed-view";

// Membership's Removed tab: everyone removed from the chapter, each with
// Restore for officers who may remove members. A deleted account isn't here:
// there's nothing left to restore.
export const instant = false;
export default async function RemovedPage() {
  await requireFeature("remove-members");
  const access = await getRequestAccess();
  if (!access || !seesRemoved(access)) {
    return (
      <Page title="Membership" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [rows, settings, rosterOn, invitesOn, sharing] = await Promise.all([
    listRemoved(db),
    getChapterSettings(db),
    isOn(db, "roster", access),
    isOn(db, "invitations", access),
    isOn(db, "calendar-sharing", access),
  ]);
  const invites = invitesOn && can(access, "invite-and-import-members");
  const canRestore = can(access, "remove-members");
  const [members, invitations, lost] = await Promise.all([
    rosterOn ? countMembers(db) : null,
    invites ? listInvitations(db) : null,
    canRestore ? lostStatuses(db, access) : null,
  ]);
  return (
    <RemovedView
      items={rows.map((r) => ({
        id: r.id,
        name: r.name,
        initials: r.initials,
        photoUrl: r.photoUrl,
        on: formatChapterTime(r.removedAt, settings.timeZone, "MMM d"),
        by: r.removedBy,
        lost: lost?.get(r.id) ?? null,
      }))}
      canRestore={canRestore}
      sharing={sharing}
      profilesOn={rosterOn}
      counts={{
        members,
        invitations:
          invitations?.filter((i) => i.state !== "accepted").length ?? null,
      }}
    />
  );
}
