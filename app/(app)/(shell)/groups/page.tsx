import { isUuid } from "@/lib/uuid";
import { and, eq, inArray } from "drizzle-orm";
import { Network } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Banner } from "@/components/ui/banner";
import { getDb, type Database } from "@/server/db";
import { positionHolders, positions } from "@/server/db/schema";
import { requireFeature } from "@/server/features/page";
import { executiveBoardChange, leaderChange, leading } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page, WayBack } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { NameWayBack } from "./back";
import { firstPosition, loadList, nextEmpty, pageTerms } from "./data";
import { NewGroupButton } from "./group-buttons";
import { GroupDetails } from "./group-details";
import type { GroupFormData } from "./group-form";
import { GroupList, type Chosen } from "./list";
import { PositionDetails } from "./position-details";

// Groups and positions, on one page: the groups and their positions, and the
// details of the one chosen beside them.
export const instant = false;

const TITLE = "Groups and positions";

type Props = {
  searchParams: Promise<{
    position?: string;
    group?: string;
    assign?: string;
    edit?: string;
  }>;
};

export default async function GroupsPage({ searchParams }: Props) {
  await requireFeature("groups-and-positions");
  const access = await getRequestAccess();
  const query = await searchParams;
  const positionId = isUuid(query.position ?? "") ? query.position! : null;
  const groupId = isUuid(query.group ?? "") ? query.group! : null;
  const db = getDb();
  const terms = await pageTerms(db);

  if (!access || !can(access, "manage-groups-and-positions")) {
    // A position's holders read about it.
    const termIds = [terms.term?.id, terms.next?.id].filter(
      (id) => id !== undefined,
    );
    const [holds] =
      access && positionId && termIds.length
        ? await db
            .select({ id: positionHolders.positionId })
            .from(positionHolders)
            .where(
              and(
                eq(positionHolders.positionId, positionId),
                eq(positionHolders.memberId, access.memberId),
                inArray(positionHolders.termId, termIds),
              ),
            )
            .limit(1)
        : [];
    return (
      <Page title={TITLE} width="form" titleInContent={Boolean(holds)}>
        {holds ? (
          <>
            <NameWayBack label="Your profile" href="/profile" />
            <WayBack
              parent={{ label: "Your profile", href: "/profile" }}
              slash={false}
              className="mb-4"
            />
            <PositionDetails
              positionId={holds.id}
              access={access!}
              pageTerms={terms}
              holder
              explicit
            />
          </>
        ) : (
          <NoPermission />
        )}
      </Page>
    );
  }

  // Answered before anything is drawn, so that without scripts the page
  // still says it can't show this.
  if (positionId && !(await positionShows(db, positionId))) notFound();

  const assigning = Boolean(terms.next && query.assign === terms.next.id);
  const { list, groups } = await loadList(db, terms, assigning);
  const group = groupId ? groups.find((g) => g.id === groupId) : undefined;
  const first = firstPosition(groups, assigning);
  const chosen: Chosen | null = positionId
    ? { kind: "position", id: positionId, explicit: true }
    : group
      ? { kind: "group", id: group.id, explicit: true }
      : first
        ? { kind: "position", id: first.id, explicit: false }
        : groups[0]
          ? { kind: "group", id: groups[0].id, explicit: false }
          : null;
  const explicit = chosen?.explicit ?? false;

  const board = groups.find((g) => g.isExecutiveBoard);
  const chosenGroup =
    chosen?.kind === "group"
      ? groups.find((g) => g.id === chosen.id)
      : undefined;
  const who = await leading(db);
  const unled = groups.filter((g) =>
    board?.positions.some((p) => p.id === g.ledBy),
  ).length;

  /** What New group, or this group's Edit, asks about. */
  async function formData(forGroup: string): Promise<GroupFormData> {
    const change = terms.term
      ? await executiveBoardChange(db, forGroup, terms.term.id)
      : { stopIds: [], startIds: [] };
    const leaders = [
      { id: "", name: "Not assigned" },
      ...(board?.positions.map((p) => ({ id: p.id, name: p.name })) ?? []),
    ].map((l) => ({ ...l, ...leaderChange(who, forGroup, l.id || null) }));
    const names = await loadMemberNames(db, [
      ...change.stopIds,
      ...change.startIds,
      ...leaders.flatMap((l) => [...l.startIds, ...l.stopIds]),
    ]);
    const named = (ids: string[]) =>
      ids.map((id) => names.get(id)?.name ?? "").sort();
    return {
      board: board ? { id: board.id, name: board.name } : null,
      change: {
        stop: named(change.stopIds),
        start: named(change.startIds),
        unled,
      },
      leaders: leaders.map((l) => ({
        id: l.id,
        name: l.name,
        starts: named(l.startIds),
        stops: named(l.stopIds),
      })),
    };
  }
  // Nobody is in a new group, so it's asked about as one that isn't there.
  const newForm = await formData("00000000-0000-4000-8000-000000000000");
  const form = chosenGroup ? await formData(chosenGroup.id) : null;

  const leadingPosition = board?.positions.find(
    (p) => p.id === chosenGroup?.ledBy,
  );
  const leader = leadingPosition
    ? {
        id: leadingPosition.id,
        name: leadingPosition.name,
        holders:
          list.groups
            .flatMap((g) => g.positions)
            .find((p) => p.id === leadingPosition.id)?.holders ?? [],
      }
    : null;

  return (
    // On a phone, what's chosen opens as a view of its own.
    <div className={explicit ? "max-lg:[&>div>header]:hidden" : undefined}>
      <Page
        title={TITLE}
        width="full"
        actions={groups.length > 0 && <NewGroupButton data={newForm} />}
      >
        {explicit && <NameWayBack label={TITLE} href="/groups" />}
        {!board && groups.length > 0 && (
          <Banner
            className="mb-4"
            action={
              <Link
                href={`/groups?group=${groups[0]!.id}&edit=1`}
                className="text-link"
              >
                Choose a group
              </Link>
            }
          >
            No executive board.
          </Banner>
        )}
        {groups.length === 0 && list.gone.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
            <Network aria-hidden className="size-6 text-fg-muted" />
            <h2 className="text-base leading-6 font-semibold">No groups</h2>
            <NewGroupButton data={newForm} variant="default" />
          </div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(416px,2fr)]">
            <div className={explicit ? "min-w-0 max-lg:hidden" : "min-w-0"}>
              <GroupList data={list} chosen={chosen} />
            </div>
            <div
              className={
                explicit
                  ? "min-w-0 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-1.5rem)] lg:overflow-y-auto"
                  : "min-w-0 max-lg:hidden lg:sticky lg:top-3 lg:max-h-[calc(100dvh-1.5rem)] lg:overflow-y-auto"
              }
            >
              {chosen?.kind === "position" && (
                <PositionDetails
                  key={chosen.id}
                  positionId={chosen.id}
                  access={access}
                  pageTerms={terms}
                  assigning={list.assigning}
                  explicit={explicit}
                  nextEmpty={
                    list.assigning
                      ? nextEmpty(groups, chosen.id, terms.next!.id)
                      : null
                  }
                />
              )}
              {chosenGroup && form && (
                <GroupDetails
                  group={chosenGroup}
                  access={access}
                  data={form}
                  leader={leader}
                  startOpen={query.edit !== undefined}
                  explicit={explicit}
                />
              )}
            </div>
          </div>
        )}
      </Page>
    </div>
  );
}

/** Whether there's a position to show: one that's there or disabled. */
async function positionShows(db: Database, id: string) {
  const [position] = await db
    .select({
      deletedAt: positions.deletedAt,
      disabledAt: positions.disabledAt,
    })
    .from(positions)
    .where(eq(positions.id, id));
  return Boolean(position && (!position.deletedAt || position.disabledAt));
}
