import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { pnmSightFor } from "@/server/family-sight";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { listInvitations } from "@/server/invitations";
import { can } from "@/server/permissions/check";
import { loadStatuses } from "@/server/members/roster";
import type { LinkFilter } from "@/server/members/table-view";
import { now } from "@/server/clock";
import { NoPermission } from "../../settings/frame";
import { removedTabCount } from "../removed/count";
import { loadForRequest } from "./load";
import { OfficerTableView } from "./officer-table";

// Membership's Members tab: the officer table, where officers change member
// records one at a time or many at once. Reports' lists of profiles to fix open
// it on the same people: ?missing=any, ?missing={field id} or ?bounces=1.
export const instant = false;
type Props = { searchParams: Promise<{ missing?: string; bounces?: string }> };

export default async function ManageMembersPage({ searchParams }: Props) {
  await requireFeature("roster");
  const [loaded, { missing, bounces }] = await Promise.all([
    loadForRequest(),
    searchParams,
  ]);
  if (!loaded) {
    return (
      <Page title="Membership" width="full">
        <NoPermission />
      </Page>
    );
  }
  const { access, table } = loaded;
  const db = getDb();
  const importing = await isOn(db, "invitations", access);
  const invites = importing && can(access, "invite-and-import-members");
  const [[invitations, statuses], removed, pnmsSee] = await Promise.all([
    invites
      ? Promise.all([listInvitations(db), loadStatuses(db)])
      : ([null, []] as const),
    removedTabCount(db, access),
    pnmSightFor(db, access),
  ]);
  // A field nobody is asked for any more would list no one.
  const known =
    table.missingFields !== null &&
    (missing === "any" ||
      table.missingFields.asked.some((f) => f.id === missing));
  const link: LinkFilter = known
    ? {
        missing,
        notStatus: table.missingFields?.leftOutStatusId ?? undefined,
      }
    : {};
  // Only those who run the roster see whose email bounces here.
  const onBounces = bounces === "1" && can(access, "manage-the-roster");
  return (
    <OfficerTableView
      // A link here from Reports starts the filters afresh.
      key={`${link.missing ?? ""}:${onBounces}`}
      opensOn={{ link, bounces: onBounces }}
      table={table}
      self={access.memberId}
      canEdit={
        can(access, "manage-the-roster") ||
        can(access, "change-a-members-status")
      }
      invitations={
        invitations && {
          waiting: invitations.filter((i) => i.state !== "accepted").length,
          statuses,
        }
      }
      removed={removed}
      canUpdate={importing && can(access, "manage-the-roster")}
      pnmsSee={pnmsSee}
      canDownload={can(access, "download-csvs")}
      now={now().getTime()}
    />
  );
}
