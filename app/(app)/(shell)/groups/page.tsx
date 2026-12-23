import { ChevronRight, Network } from "lucide-react";
import Link from "next/link";
import { Banner } from "@/components/ui/banner";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listGroups, officerIds } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { AssignButton, NewGroupButton } from "./list-buttons";
import { plural } from "./parts";

// Groups and positions: every group, the executive board first, with how
// many positions and holders each has this term.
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
  const officerNames = [...(await loadMemberNames(db, officers)).values()]
    .map((m) => m.name)
    .sort();
  const empty = term
    ? groups.flatMap((g) =>
        g.positions.filter((p) => !p.holderIds.length).map((p) => p.called),
      )
    : [];
  const board = groups.find((g) => g.isExecutiveBoard);
  const newGroup = <NewGroupButton officers={officerNames} />;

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
          <NewGroupButton officers={officerNames} variant="default" />
        </div>
      ) : (
        <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
          {groups.map((g) => {
            const holders = new Set(g.positions.flatMap((p) => p.holderIds));
            return (
              <li
                key={g.id}
                className="border-t border-border-muted first:border-0"
              >
                <Link
                  href={`/groups/${g.id}`}
                  prefetch={false}
                  className="flex min-h-14 items-center gap-2 px-4 py-2 focus-inside hover:bg-control-hover"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={TYPE.itemTitle}>{g.name}</span>
                      {g.isExecutiveBoard && (
                        <StatusLabel>Executive board</StatusLabel>
                      )}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {plural(g.positions.length, "position")} ·{" "}
                      {plural(holders.size, "holder")}
                    </span>
                  </span>
                  <ChevronRight aria-hidden className="size-4 text-fg-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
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
