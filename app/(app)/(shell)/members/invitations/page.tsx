import { Page } from "@/app/(app)/_shell/page-frame";
import { formatChapterTime } from "@/server/chapter-time";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { countMembers } from "@/server/members/removal";
import { pnmSightFor } from "@/server/family-sight";
import { isOn } from "@/server/features/check";
import { emailNow } from "@/server/email/now";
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
const NOT_SENT: Record<
  Exclude<NotSentReason, "not-delivered"> | "unknown",
  string
> = {
  unknown: "",
  removed: "They weren't in the chapter that day.",
  bouncing: "Their email was bouncing.",
  "no-email": "They had no email that day.",
  expired: "Their link had run out.",
  "too-late": "The app stopped trying after 30 days.",
  "email-changed": "Their email was changed, so the old invitation stopped.",
};

export default async function InvitationsPage() {
  await requireFeature("invitations");
  const access = await getRequestAccess();
  if (!access || !can(access, "invite-and-import-members")) {
    return (
      <Page title="Membership" width="full">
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
  const why = (reason: keyof typeof NOT_SENT | null) =>
    reason === "removed" && removed === null ? null : reason;
  const goingOut = rows.filter((r) => r.state === "going-out");
  const held = goingOut.find((r) => r.sentAt > now());
  const due = goingOut.filter((r) => r.sentAt <= now()).length;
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
        : r.notSentReason === "not-delivered"
          ? `Gmail couldn't deliver it on ${day(r.sentAt)}. It may go through now.`
          : r.notSentReason === "email-changed"
            ? NOT_SENT[r.notSentReason]
            : [
                // Before the day it was due, it's the day they were imported.
                `Not sent ${day(r.sentAt > now() ? r.createdAt : r.sentAt)}.`,
                NOT_SENT[why(r.notSentReason) ?? "unknown"],
              ]
                .filter(Boolean)
                .join(" "),
    hasLink: r.notSentReason === "not-delivered",
    goesOut:
      r.state !== "going-out"
        ? null
        : r.sentAt > now()
          ? `Goes out ${day(r.sentAt)}`
          : `Due ${day(r.sentAt)}`,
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
          : r.state === "no-email" || r.state === "going-out"
            ? "—"
            : r.state === "not-sent"
              ? "—"
              : day(r.expiresAt),
  }));
  return (
    <InvitationsView
      items={items}
      due={due}
      // Asked only while the page has something to say about it.
      email={due > 0 ? await emailNow() : "works"}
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
