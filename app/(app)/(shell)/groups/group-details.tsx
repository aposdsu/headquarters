import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import type { GroupRow } from "@/server/groups";
import { rolesGivenTo } from "@/server/roles-held";
import { termForToday } from "@/server/terms";
import { can, type Access } from "@/server/permissions/check";
import { endsAChat, listChapterChats } from "@/server/messages/chapter-chats";
import { RolesBox } from "../roles/roles-box";
import { GroupChat } from "./chat-box";
import { DetailTitle } from "./title";
import { DeleteGroup, GroupButtons } from "./group-buttons";
import type { GroupFormData } from "./group-form";

// A chosen group's details: only what the list doesn't already say.

export async function GroupDetails({
  group,
  access,
  data,
  leader,
  startOpen,
  explicit,
}: {
  group: GroupRow;
  access: Access;
  data: GroupFormData;
  /** The leading position and who holds it. */
  leader: { id: string; name: string; holders: string[] } | null;
  startOpen: boolean;
  /** Chosen, not only shown because nothing is. */
  explicit: boolean;
}) {
  const db = getDb();
  const positionIds = group.positions.map((p) => p.id);
  const plain = !group.isExecutiveBoard && !group.isTesters;
  const giving =
    can(access, "assign-roles") && (await isOn(db, "roles-and-grants", access));
  const term = giving ? await termForToday(db) : null;
  const given = term
    ? await rolesGivenTo(db, term.id, [
        { kind: "group", id: group.id, from: "Group" },
        ...(leader
          ? [
              {
                kind: "position" as const,
                id: leader.id,
                from: "Whoever leads it",
              },
            ]
          : []),
      ])
    : null;
  const [chats, endsChat, { timeZone }] = await Promise.all([
    listChapterChats(db, access, { groupId: group.id }),
    isOn(db, "messages", access).then(
      (on) => on && endsAChat(db, { id: group.id, positionIds }),
    ),
    getChapterSettings(db),
  ]);
  return (
    <section
      aria-label={group.name}
      className="flex min-w-0 flex-col gap-4 pb-6"
    >
      <div className="flex flex-col gap-1">
        <DetailTitle key={group.id} opened={explicit}>
          {group.name}
        </DetailTitle>
        {(group.isExecutiveBoard || group.isTesters) && (
          <p className={cn("text-fg-muted", TYPE.small)}>
            {group.isExecutiveBoard
              ? "Holders are officers."
              : "Holders can use features in testing."}
          </p>
        )}
      </div>
      <GroupButtons
        key={group.id}
        group={{
          id: group.id,
          name: group.name,
          executive: group.isExecutiveBoard,
          ledBy: group.ledBy ?? null,
        }}
        data={data}
        startOpen={startOpen}
        leader={plain ? leader : undefined}
      />
      {chats && (
        <GroupChat
          key={group.id}
          group={{ id: group.id, name: group.name }}
          chats={chats.filter((chat) => chat.readOnlyUntil === null)}
          me={access.memberId}
          timeZone={timeZone}
        />
      )}
      {given && (
        <RolesBox
          key={`roles-${group.id}`}
          recipient={{ kind: "group", id: group.id, name: group.name }}
          roles={given}
        />
      )}
      {plain && (
        <DeleteGroup
          key={group.id}
          group={{ id: group.id, name: group.name }}
          leader={leader?.name ?? null}
          endsChat={endsChat}
        />
      )}
    </section>
  );
}
