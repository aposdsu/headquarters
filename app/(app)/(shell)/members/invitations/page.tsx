import { Page } from "@/app/(app)/_shell/page-frame";
import { formatChapterTime } from "@/server/chapter-time";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { countMembers } from "@/server/members/removal";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { listInvitations } from "@/server/invitations";
import { loadStatuses } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { NoPermission } from "../../settings/frame";
import { removedTabCount } from "../removed/count";
import { InvitationsView, type InvitationItem } from "./invitations-view";

// Membership's Invitations tab: who has been invited, and the way to invite
// someone.
export const instant = false;
export default async function InvitationsPage() {
  await requireFeature("invitations");
  const access = await getRequestAccess();
  if (!access || !can(access, "invite-and-import-members")) {
    return (
      <Page title="Membership" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [rows, statuses, term, settings, profilesOn, members, removed] =
    await Promise.all([
      listInvitations(db),
      loadStatuses(db),
      termForToday(db),
      getChapterSettings(db),
      isOn(db, "roster", access),
      countMembers(db),
      removedTabCount(db, access),
    ]);
  const day = (at: Date) => formatChapterTime(at, settings.timeZone, "MMM d");
  const items: InvitationItem[] = rows.map((r) => ({
    id: r.id,
    memberId: r.memberId,
    name: r.name,
    email: r.email,
    state: r.state,
    bounced: r.bouncedAt ? `Bounced ${day(r.bouncedAt)}` : null,
    sent:
      r.state === "no-email"
        ? `Imported ${day(r.createdAt)}`
        : r.state === "not-sent"
          ? "—"
          : day(r.sentAt),
    ends:
      r.state === "accepted" && r.acceptedAt
        ? `Accepted ${day(r.acceptedAt)}`
        : r.state === "expired"
          ? `Expired ${day(r.expiresAt)}`
          : r.state === "no-email" || r.state === "not-sent"
            ? "—"
            : day(r.expiresAt),
  }));
  return (
    <InvitationsView
      items={items}
      statuses={statuses}
      term={term?.name ?? null}
      profilesOn={profilesOn}
      members={profilesOn ? members : null}
      removed={removed}
      canUpdate={
        can(access, "manage-the-roster") && (await isOn(db, "roster", access))
      }
    />
  );
}
