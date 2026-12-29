import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { namesLine } from "@/lib/names-line";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import {
  createdBy,
  deleteDetail,
  executiveBoardChange,
  leading,
  listGroups,
} from "@/server/groups";
import { leaderChoices, lostLeaders } from "@/server/group-form";
import { loadMemberNames } from "@/server/members/name";
import { endsAChat, listChapterChats } from "@/server/messages/chapter-chats";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { Box, DetailGrid, Facts, MutedRow, plural } from "../parts";
import { GroupChat } from "./chat-box";
import { DeleteGroup, EditGroup, NewPosition } from "./group-actions";

// A group's page: its positions with this term's holders, and its actions.
export const instant = false;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
};

export default async function GroupPage({ params, searchParams }: Props) {
  await requireFeature("groups-and-positions");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-groups-and-positions")) {
    return (
      <Page title="Group" width="list">
        <NoPermission />
      </Page>
    );
  }
  const [{ id }, { edit }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const term = await termForToday(db);
  const groupsNow = await listGroups(db, term?.id ?? null);
  const group = groupsNow.find((g) => g.id === id);
  if (!group) notFound();

  const positionIds = group.positions.map((p) => p.id);
  const members = await leading(db);
  const [change, impact, made, chats, endsChat, { timeZone }, leaders, lost] =
    await Promise.all([
      term && !group.isExecutiveBoard
        ? executiveBoardChange(db, group.id, term.id)
        : { stopIds: [], startIds: [] },
      term && !group.isExecutiveBoard && !group.isTesters
        ? deleteDetail(db, positionIds, term.id, group.id)
        : null,
      createdBy(db, "group", group.id),
      listChapterChats(db, access, { groupId: group.id }),
      isOn(db, "messages", access).then(
        (on) => on && endsAChat(db, { id: group.id, positionIds }),
      ),
      getChapterSettings(db),
      leaderChoices(db, groupsNow, members, term?.id ?? null, group.id),
      lostLeaders(db, groupsNow, members, group.id),
    ]);
  const holderIds = [...new Set(group.positions.flatMap((p) => p.holderIds))];
  // The board position that leads this group, and who holds it now.
  const boardGroup = groupsNow.find((g) => g.isExecutiveBoard);
  const leader = boardGroup?.positions.find((p) => p.id === group.ledBy);
  const leaderIds = leader ? members.holders(leader.id) : [];
  const names = await loadMemberNames(db, [
    ...leaderIds,
    ...holderIds,
    ...change.stopIds,
    ...change.startIds,
  ]);
  const nameOf = (memberId: string) => names.get(memberId)?.name ?? "";
  const sortedNames = (ids: string[]) =>
    ids.map(nameOf).sort((a, b) => a.localeCompare(b));
  const inGroup = members.own(group.id);
  const facts = [
    term && `${plural(holderIds.length, "holder")} in ${term.name}`,
    made && `Created by ${made.name}, ${format(made.at, "MMM d")}`,
  ].filter((f): f is string => Boolean(f));

  return (
    <Page title={group.name} width="list">
      <DetailGrid
        side={
          <>
            <NewPosition groupId={group.id} />
            <div className="hidden md:block">
              <Facts
                facts={[plural(group.positions.length, "position"), ...facts]}
              />
            </div>
            <EditGroup
              group={group}
              change={{
                stop: change.stopIds.map(nameOf),
                start: change.startIds.map(nameOf),
                lost,
              }}
              leaders={leaders}
              term={term?.name ?? null}
              startOpen={edit !== undefined}
            />
          </>
        }
        head={
          <>
            {group.isExecutiveBoard && (
              <div>
                <StatusLabel>Executive board</StatusLabel>
              </div>
            )}
            {leader && boardGroup && (
              <p className={TYPE.small}>
                Led by{" "}
                <Link
                  href={`/groups/${boardGroup.id}/positions/${leader.id}`}
                  className="font-semibold text-link underline"
                >
                  {leader.name}
                </Link>
                <span className="text-fg-muted">
                  {" "}
                  · {namesLine(sortedNames(leaderIds)) || "no one this term"}
                </span>
              </p>
            )}
            <p className={cn("text-fg-muted", TYPE.small)}>
              {group.isExecutiveBoard
                ? "Holders of its positions this term are officers."
                : "Its positions don't make anyone an officer."}
            </p>
            {facts.length > 0 && (
              <p className={cn("text-fg-muted md:hidden", TYPE.small)}>
                {facts.join(" · ")}
              </p>
            )}
          </>
        }
        main={
          <>
            <Box title="Positions" count={group.positions.length}>
              {group.positions.length === 0 && (
                <MutedRow>No positions yet.</MutedRow>
              )}
              {group.positions.map((p) => (
                <li
                  key={p.id}
                  className="border-t border-border-muted first:border-0"
                >
                  <Link
                    href={`/groups/${group.id}/positions/${p.id}`}
                    prefetch={false}
                    className="flex min-h-14 items-center gap-2 px-4 py-2 focus-inside hover:bg-control-hover"
                  >
                    <span className="min-w-0 flex-1">
                      <span className={cn(TYPE.itemTitle, "block")}>
                        {p.name}
                      </span>
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {holderLine(sortedNames(p.holderIds))}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden
                      className="size-4 text-fg-muted"
                    />
                  </Link>
                </li>
              ))}
            </Box>
            {chats && (
              <GroupChat
                group={{ id: group.id, name: group.name }}
                chats={chats.filter((chat) => chat.readOnlyUntil === null)}
                me={access.memberId}
                timeZone={timeZone}
              />
            )}
          </>
        }
        remove={
          impact && (
            <DeleteGroup
              group={group}
              endsChat={endsChat}
              led={
                leader
                  ? {
                      position: leader.name,
                      stops: sortedNames(
                        leaderIds.filter((i) => !inGroup.has(i)),
                      ),
                    }
                  : null
              }
              rows={[
                plural(group.positions.length, "position"),
                plural(impact.holders.length, "holder"),
                plural(impact.grants.length, "grant"),
              ].join(" · ")}
            />
          )
        }
      />
    </Page>
  );
}

/** "Maya Chen, Ethan Nguyen", and over three "… and 27 more". */
function holderLine(names: string[]) {
  if (names.length > 3) return namesLine(names);
  return names.join(", ") || "No one this term";
}
