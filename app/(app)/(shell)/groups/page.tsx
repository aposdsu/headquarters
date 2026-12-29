import { Network } from "lucide-react";
import Link from "next/link";
import { Banner } from "@/components/ui/banner";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { leaderChoices, lostLeaders } from "@/server/group-form";
import { leading, listGroups, officerIds } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { AssignButton, NewGroupButton } from "./list-buttons";
import { plural } from "./parts";
import { GroupTree } from "./tree";

// Groups and positions: the executive board, the groups each of its positions
// leads with their positions and this term's holders, then the groups nobody
// leads.
export const instant = false;

export default async function GroupsPage() {
  await requireFeature("groups-and-positions");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-groups-and-positions")) {
    return (
      <Page title="Groups and positions" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const term = await termForToday(db);
  const [groups, officers] = await Promise.all([
    listGroups(db, term?.id ?? null),
    term ? officerIds(db, term.id) : [],
  ]);
  // Everyone the page names: the officers, and each position's holders.
  const names = await loadMemberNames(db, [
    ...new Set([
      ...officers,
      ...groups.flatMap((g) => g.positions.flatMap((p) => p.holderIds)),
    ]),
  ]);
  const officerNames = officers
    .flatMap((id) => names.get(id) ?? [])
    .map((m) => m.name)
    .sort();
  const empty = term
    ? groups.flatMap((g) =>
        g.positions.filter((p) => !p.holderIds.length).map((p) => p.called),
      )
    : [];
  const board = groups.find((g) => g.isExecutiveBoard);
  const members = await leading(db);
  const change = {
    stop: officerNames,
    start: [],
    lost: await lostLeaders(db, groups, members, null),
  };
  const leaders = await leaderChoices(
    db,
    groups,
    members,
    term?.id ?? null,
    null,
  );
  const newGroup = <NewGroupButton change={change} leaders={leaders} />;

  return (
    <Page
      title="Groups and positions"
      width="list"
      actions={
        <>
          <AssignButton className="max-md:hidden" />
          {newGroup}
        </>
      }
    >
      {access.isAdmin && empty.length > 0 && (
        <Banner
          className="-mt-4 mb-4"
          action={
            <Link href="/groups/assign" className="text-link">
              Fill them
            </Link>
          }
        >
          {emptyLine(empty)}
        </Banner>
      )}
      <AssignButton className="mb-4 w-full md:hidden" />
      {term && (
        <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
          <strong className="font-semibold text-fg-default">{term.name}</strong>{" "}
          · holders shown for this term
        </p>
      )}
      {!board && groups.length > 0 && (
        <Flash
          variant="attention"
          className="mb-4"
          action={
            <Link href={`/groups/${groups[0].id}?edit=1`} className="text-link">
              Choose a group
            </Link>
          }
        >
          No group is marked as the executive board, so nobody is an officer
          yet.
        </Flash>
      )}
      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <Network aria-hidden className="size-6 text-fg-muted" />
          <h2 className="text-base leading-6 font-semibold">No groups yet</h2>
          <p className="text-fg-muted">
            Make a group for each part of the chapter, such as the Executive
            Board or a committee.
          </p>
          <NewGroupButton change={change} leaders={leaders} variant="default" />
        </div>
      ) : (
        <GroupTree groups={groups} names={names} />
      )}
    </Page>
  );
}

/** "4 positions have nobody this term: Treasurer, Academic Chair and 2 more." */
function emptyLine(names: string[]) {
  const named = names.slice(0, 2);
  const more = names.length - named.length;
  const list =
    more > 0
      ? `${named.join(", ")} and ${more} more`
      : named.length === 2
        ? `${named[0]} and ${named[1]}`
        : named[0];
  return `${plural(names.length, "position has", "positions have")} nobody this term: ${list}.`;
}
