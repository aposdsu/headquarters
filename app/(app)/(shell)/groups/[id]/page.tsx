import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import {
  createdBy,
  deleteDetail,
  executiveBoardChange,
  listGroups,
} from "@/server/groups";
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
  const group = (await listGroups(db, term?.id ?? null)).find(
    (g) => g.id === id,
  );
  if (!group) notFound();

  const positionIds = group.positions.map((p) => p.id);
  const [change, impact, made, chats, endsChat, { timeZone }] =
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
    ]);
  const holderIds = [...new Set(group.positions.flatMap((p) => p.holderIds))];
  const names = await loadMemberNames(db, [
    ...holderIds,
    ...change.stopIds,
    ...change.startIds,
  ]);
  const nameOf = (memberId: string) => names.get(memberId)?.name ?? "";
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
              }}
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
                        {p.holderIds.length
                          ? p.holderIds.map(nameOf).join(", ")
                          : "No one this term"}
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
