import { format, parseISO } from "date-fns";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import {
  createdBy,
  deleteDetail,
  listGroups,
  pickerMembers,
} from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { getRequestAccess } from "@/server/request";
import { listTerms, termForToday } from "@/server/terms";
import { Page } from "../../../../../_shell/page-frame";
import { NoPermission } from "../../../../settings/frame";
import { DetailGrid, Facts, plural } from "../../../parts";
import { DeletePosition, Holders, RenamePosition } from "./position-parts";

// A position's page: who holds it this term, and its actions. Next term's
// holders are shown read only: adding them early, hand-overs, the position
// account and its permissions come with their own features.
export const instant = false;

type Props = { params: Promise<{ id: string; positionId: string }> };

const day = (date: string) => format(parseISO(date), "MMM d");

export default async function PositionPage({ params }: Props) {
  await requireFeature("groups-and-positions");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-groups-and-positions")) {
    return (
      <Page title="Position" width="list">
        <NoPermission />
      </Page>
    );
  }
  const { id, positionId } = await params;
  if (![id, positionId].every((v) => /^[0-9a-f-]{36}$/i.test(v))) notFound();
  const db = getDb();
  const [today, terms] = await Promise.all([termForToday(db), listTerms(db)]);
  const term = terms.find((t) => t.id === today?.id);
  // The first term to start after this one, if it's set up.
  const next = term
    ? terms.filter((t) => t.startsOn > term.endsOn).at(-1)
    : undefined;
  const [now, later] = await Promise.all([
    listGroups(db, term?.id ?? null),
    next ? listGroups(db, next.id) : [],
  ]);
  const group = now.find((g) => g.id === id);
  const position = group?.positions.find((p) => p.id === positionId);
  if (!group || !position) notFound();
  const nextIds =
    later.flatMap((g) => g.positions).find((p) => p.id === position.id)
      ?.holderIds ?? [];

  const [names, impact, made, members] = await Promise.all([
    loadMemberNames(db, [...position.holderIds, ...nextIds]),
    term ? deleteDetail(db, [position.id], term.id) : null,
    createdBy(db, "position", position.id),
    profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
  ]);
  const people = (ids: string[]) =>
    ids
      .map((i) => names.get(i))
      .filter((m) => m !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));

  const facts = [
    `${plural(position.holderIds.length, "holder")} this term`,
    next && `${nextIds.length} next term`,
    made && `Created by ${made.name}, ${format(made.at, "MMM d")}`,
  ].filter((f): f is string => Boolean(f));

  return (
    <Page title={position.name} width="list">
      <DetailGrid
        head={
          <p className={cn("text-fg-muted", TYPE.small)}>
            <Link href={`/groups/${group.id}`} className="text-link">
              {group.name}
            </Link>
            {group.isExecutiveBoard && " · makes its holders officers"}
          </p>
        }
        side={
          <>
            <Facts facts={facts} />
            <RenamePosition position={position} />
          </>
        }
        main={
          <>
            {term && (
              <Holders
                positionId={position.id}
                positionName={position.name}
                term={{ id: term.id, name: term.name }}
                aside={`${day(term.startsOn)} to ${day(term.endsOn)}`}
                holders={people(position.holderIds).map((m) => ({
                  ...m,
                  also:
                    next && nextIds.includes(m.id)
                      ? `Also holds it in ${next.name}`
                      : undefined,
                }))}
                members={members}
              />
            )}
            {next && (
              <Holders
                positionId={position.id}
                positionName={position.name}
                term={{ id: next.id, name: next.name }}
                aside={`From ${day(next.startsOn)}`}
                holders={people(nextIds)}
                members={[]}
                editable={false}
              />
            )}
          </>
        }
        remove={
          impact && (
            <DeletePosition
              position={position}
              groupId={group.id}
              holders={impact.holders.map((m) => m.name)}
              grants={impact.grants}
            />
          )
        }
      />
    </Page>
  );
}
