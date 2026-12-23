import { Page } from "@/app/(app)/_shell/page-frame";
import { formatChapterTime } from "@/server/chapter-time";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { countMembers } from "@/server/members/removal";
import { pnmSightFor } from "@/server/family-sight";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { listInvitations, type NotSentReason } from "@/server/invitations";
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
/** Why one wasn't sent, so an officer knows whether sending it again will work. */
const NOT_SENT: Record<NotSentReason | "unknown", string> = {
  unknown: "",
  removed: "They weren't in the chapter that day.",
  bouncing: "Their email was bouncing.",
  "no-email": "They had no email that day.",
  expired: "Their link had run out.",
  "email-changed": "Their email was changed, so the old invitation stopped.",
};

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
  const [
    rows,
    statuses,
    term,
    settings,
    profilesOn,
    members,
    removed,
    pnmsSee,
  ] = await Promise.all([
    listInvitations(db),
    loadStatuses(db),
    termForToday(db),
    getChapterSettings(db),
    isOn(db, "roster", access),
    countMembers(db),
    removedTabCount(db, access),
    pnmSightFor(db, access),
  ]);
  const day = (at: Date) => formatChapterTime(at, settings.timeZone, "MMM d");
  // Why one wasn't sent can be that they'd been removed, which only whoever
  // sees the Removed tab may know.
  const why = (r: (typeof rows)[number]) =>
    r.notSentReason === "removed" && removed === null ? null : r.notSentReason;
  const held = rows.find((r) => r.state === "waiting" && r.sentAt > now());
  const items: InvitationItem[] = rows.map((r) => ({
    id: r.id,
    memberId: r.memberId,
    name: r.name,
    email: r.email,
    state: r.state,
    bounced: r.bouncedAt ? `Bounced ${day(r.bouncedAt)}` : null,
    notSent:
      r.state !== "not-sent"
        ? null
        : r.notSentReason === "email-changed"
          ? NOT_SENT[r.notSentReason]
          : [
              // Before the day it was due, it's the day they were imported.
              `Not sent ${day(r.sentAt > now() ? r.createdAt : r.sentAt)}.`,
              NOT_SENT[why(r) ?? "unknown"],
            ]
              .filter(Boolean)
              .join(" "),
    sent:
      r.state === "no-email"
        ? `Imported ${day(r.createdAt)}`
        : r.state === "not-sent"
          ? "–"
          : day(r.sentAt),
    ends:
      r.state === "accepted" && r.acceptedAt
        ? `Accepted ${day(r.acceptedAt)}`
        : r.state === "expired"
          ? `Expired ${day(r.expiresAt)}`
          : r.state === "no-email"
            ? "—"
            : r.state === "not-sent"
              ? "–"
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
      held={
        held
          ? { at: held.sentAt.toISOString(), timeZone: settings.timeZone }
          : null
      }
      pnmsSee={pnmsSee}
      canUpdate={
        can(access, "manage-the-roster") && (await isOn(db, "roster", access))
      }
    />
  );
}
