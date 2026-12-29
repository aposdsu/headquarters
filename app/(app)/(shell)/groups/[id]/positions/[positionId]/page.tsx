import { format, parseISO } from "date-fns";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { TYPE } from "@/components/ui/type";
import { heldDates } from "@/lib/held-dates";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { admins, positions } from "@/server/db/schema";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import {
  createdBy,
  deleteDetail,
  listGroups,
  listPositionOverrides,
  pickerMembers,
} from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { can } from "@/server/permissions/check";
import { hiddenPermissions } from "@/server/permissions/offered";
import { listEndedHoldings } from "@/server/position-holdings";
import { profileViewer } from "@/server/profile-fields";
import { getRequestAccess } from "@/server/request";
import { listGrants, listRoles } from "@/server/roles";
import { whoCarriesOn } from "@/server/term-start";
import { listTerms, termForToday, termIncludingToday } from "@/server/terms";
import { carriesOnLine } from "../../../carries-on";
import { loadTransition } from "@/server/transitions";
import { Page } from "../../../../../_shell/page-frame";
import { grantLine } from "../../../../permissions/parts";
import { NoPermission } from "../../../../settings/frame";
import { Box, DetailGrid, Facts, MutedRow, plural } from "../../../parts";
import { losesAndShows, theirProfile } from "../../../still-shows";
import {
  DeletePosition,
  Holders,
  PositionAccount,
  RenamePosition,
} from "./position-parts";
import { TransitionBox } from "./transition-box";
import { PositionPermissions } from "./position-permissions";

// A position's page: who holds it this term and next, its own Google
// account, its transition to next term (once transitions are switched on),
// what it can do (the roles that reach it and its overrides, once roles and
// grants are switched on), and its actions. Its holders see it read only.
export const instant = false;

type Props = { params: Promise<{ id: string; positionId: string }> };

const day = (date: string) => format(parseISO(date), "MMM d");

export default async function PositionPage({ params }: Props) {
  await requireFeature("groups-and-positions");
  const access = await getRequestAccess();
  const denied = (
    <Page title="Position" width="list">
      <NoPermission />
    </Page>
  );
  if (!access) return denied;
  const manage = can(access, "manage-groups-and-positions");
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
  // Its holders, this term's and next's, see the page without changing it.
  const holds = [...position.holderIds, ...nextIds].includes(access.memberId);
  if (!manage && !holds) return denied;

  // Holders without the groups permission only read the page.
  const changesPermissions = manage && can(access, "change-permissions");
  const [rolesOn, transitionsOn] = await Promise.all([
    isOn(db, "roles-and-grants", access),
    isOn(db, "transitions", access),
  ]);
  // Who was taken off it while this term ran, when the chapter shows that.
  const ended = term ? await listEndedHoldings(db, position.id, term.id) : [];
  const [
    names,
    impact,
    made,
    members,
    account,
    settings,
    overrides,
    termGrants,
    allRoles,
    adminIds,
    hidden,
  ] = await Promise.all([
    loadMemberNames(db, [
      ...position.holderIds,
      ...nextIds,
      ...ended.map((e) => e.memberId),
    ]),
    term && manage ? deleteDetail(db, [position.id], term.id) : null,
    createdBy(db, "position", position.id),
    manage
      ? profileViewer(db, access).then((viewer) => pickerMembers(db, viewer))
      : [],
    db
      .select({ email: positions.accountEmail })
      .from(positions)
      .where(eq(positions.id, position.id))
      .then(([row]) => row?.email ?? null),
    getChapterSettings(db),
    rolesOn ? listPositionOverrides(db, position.id) : [],
    rolesOn && term ? listGrants(db, term.id) : [],
    rolesOn ? listRoles(db) : [],
    changesPermissions
      ? db
          .select({ id: admins.memberId })
          .from(admins)
          .then((rows) => new Set(rows.map((r) => r.id)))
      : null,
    hiddenPermissions(db),
  ]);
  const transition =
    transitionsOn && next
      ? await loadTransition(db, { positionId: position.id, toTermId: next.id })
      : null;
  const shownOverrides = overrides.filter((o) => !hidden.has(o.permission));
  const leads = now.filter((g) => g.ledBy === position.id);
  // The grants that reach the position: its own, its group's, and those of the
  // groups it leads.
  const reaching = termGrants.flatMap((g) => {
    const { kind, id } = g.holder;
    if (kind === "group" && id === group.id) return g;
    if (kind === "group" && leads.some((led) => led.id === id)) {
      return { ...g, leads: true };
    }
    if (kind !== "position" || id !== position.id) return [];
    // This page says whose position it is.
    return { ...g, holder: { ...g.holder, name: position.name } };
  });
  const givenBy: Record<string, string> = {};
  for (const g of reaching) {
    const role = allRoles.find((r) => r.id === g.roleId);
    for (const p of role?.permissions ?? []) givenBy[p] ??= g.holder.name;
  }
  // Whether they can follow a link to the Workspace domain field.
  const canSetDomain =
    can(access, "change-chapter-settings") &&
    (await isOn(db, "chapter-setup", access));
  const people = (ids: string[]) =>
    ids
      .map((i) => names.get(i))
      .filter((m) => m !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));

  // Once a hand-over is done, next term's holders have the position's
  // permissions in place of this term's, and between terms nobody has them.
  const handedOver = Boolean(transition?.completedAt);
  const carriesOn =
    manage && next ? (await whoCarriesOn(db, next.id))[position.id] : undefined;
  const running = term?.id === (await termIncludingToday(db))?.id;

  const endedShow = running && settings.showEndedPositions;

  const facts = [
    `${plural(position.holderIds.length, "holder")} this term`,
    next && `${nextIds.length} next term`,
    made && `Created by ${made.name}, ${format(made.at, "MMM d")}`,
  ].filter((f): f is string => Boolean(f));

  return (
    <Page title={position.name} width="list">
      <DetailGrid
        head={
          <>
            <p className={cn("text-fg-muted", TYPE.small)}>
              {manage ? (
                <Link
                  href={`/groups/${group.id}`}
                  // Underlined where words follow it; alone, it's plainly a link.
                  className={cn(
                    "text-link hover:underline",
                    group.isExecutiveBoard && "underline",
                  )}
                >
                  {group.name}
                </Link>
              ) : (
                group.name
              )}
              {group.isExecutiveBoard && " · makes its holders officers"}
            </p>
            {leads.length > 0 && (
              <p className={cn("text-fg-muted", TYPE.small)}>
                Leads{" "}
                {leads.map((g, i) => (
                  <Fragment key={g.id}>
                    {i > 0 && (i === leads.length - 1 ? " and " : ", ")}
                    {manage ? (
                      <Link
                        href={`/groups/${g.id}`}
                        className="text-link underline"
                      >
                        {g.name}
                      </Link>
                    ) : (
                      g.name
                    )}
                  </Fragment>
                ))}
              </p>
            )}
          </>
        }
        side={
          <>
            <Facts facts={facts} />
            {manage && <RenamePosition position={position} />}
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
                ended={ended.flatMap(({ memberId, ...held }) => {
                  const m = names.get(memberId);
                  return m
                    ? [{ ...m, dates: heldDates(held), until: held.until }]
                    : [];
                })}
                members={members}
                keepsDates={running}
                removed={
                  handedOver && running
                    ? `They've handed it over, so nothing changes now. ${theirProfile(term.name, endedShow)}`
                    : !running
                      ? `${theirProfile(term.name, false)} What they can do now doesn't change.`
                      : losesAndShows(
                          `They lose what ${position.name} gives them now`,
                          term.name,
                          endedShow,
                        )
                }
                editable={manage}
              />
            )}
            {next ? (
              <Holders
                positionId={position.id}
                positionName={position.name}
                term={{ id: next.id, name: next.name }}
                aside={`From ${day(next.startsOn)}`}
                // Without transitions, positions follow the terms' dates.
                note={
                  term &&
                  (transitionsOn
                    ? `They get the position's permissions when the hand-over is done, or on ${day(next.startsOn)}.`
                    : `They get the position's permissions on ${day(next.startsOn)}. ${term.name} holders keep theirs until ${day(term.endsOn)}.`)
                }
                holders={people(nextIds)}
                // Once handed over, they have what it gives now.
                keepsDates={handedOver && running}
                nobody={carriesOn && carriesOnLine(carriesOn)}
                members={members}
                removed={
                  handedOver && running
                    ? `They lose what ${position.name} gives them now, and won't hold it in ${next.name}. This term's holders don't get it back.`
                    : `They won't hold ${position.name} in ${next.name}. Nothing changes this term.`
                }
                editable={manage}
              />
            ) : (
              term && (
                <Box title="Next term's holders">
                  <MutedRow>
                    <span>
                      There&apos;s no next term yet.
                      {can(access, "change-chapter-settings") ? (
                        <>
                          {" "}
                          <Link
                            href="/settings/chapter/terms"
                            className="text-link underline"
                          >
                            Add one in Settings, under Terms
                          </Link>
                        </>
                      ) : (
                        " An admin adds one in Settings, under Terms."
                      )}
                    </span>
                  </MutedRow>
                </Box>
              )
            )}
            {transition && (
              <TransitionBox
                transition={transition}
                canComplete={access.isAdmin || access.onExecutiveBoard}
                timeZone={settings.timeZone}
              />
            )}
            <PositionAccount
              positionId={position.id}
              positionName={position.name}
              email={account}
              domain={settings.workspaceDomain}
              canSetDomain={canSetDomain}
              editable={manage}
            />
            {rolesOn && (
              <PositionPermissions
                positionId={position.id}
                positionName={position.name}
                holderCount={position.holderIds.length}
                adminHolders={people(
                  position.holderIds.filter((i) => adminIds?.has(i)),
                ).map((m) => m.name)}
                roles={reaching.map((g) => ({
                  id: g.id,
                  roleId: g.roleId,
                  roleName: g.roleName,
                  meta: grantLine(
                    g.holder,
                    g.termName,
                    "leads" in g && g.leads === true,
                  ),
                }))}
                overrides={shownOverrides.map((o) => ({
                  id: o.id,
                  permission: o.permission,
                  effect: o.effect,
                  meta: o.setBy
                    ? `Set by ${o.setBy.name}, ${format(o.setAt, "MMM d")}`
                    : `Set on ${format(o.setAt, "MMM d")}`,
                }))}
                givenBy={givenBy}
                editable={changesPermissions}
                hidden={[...hidden]}
                linkRoles={manage}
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
              overrides={shownOverrides.length}
              leads={leads.map((g) => g.name)}
            />
          )
        }
      />
    </Page>
  );
}
