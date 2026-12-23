import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { loadReach } from "./audience.ts";
import type { Database } from "./db/index.ts";
import {
  auditLog,
  calendarEditors,
  grants,
  groups,
  positions,
  roles,
} from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import type { Access } from "./permissions/check.ts";
import { loadPositionNames } from "./position-names.ts";
import { termIncludingToday } from "./terms.ts";

export type EditorKind = "position" | "group" | "role" | "member";

export type CalendarEditor = {
  kind: EditorKind;
  id: string;
  name: string;
  /** Who it reaches this term: "Position · Maya Chen", "Group · 11 members". */
  line: string;
  /** A member's initials, for their avatar. */
  initials?: string;
  /** The member who made the calendar, or its requirement. */
  madeIt: boolean;
  /** It reaches the member looking at the page. */
  reachesYou: boolean;
};

const ORDER: EditorKind[] = ["position", "group", "role", "member"];
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * A calendar's editors as Who can edit lists them: positions, then groups,
 * roles and single members, each by name, with who it reaches this term.
 */
export async function listCalendarEditors(
  db: Database,
  calendar: { id: string; requirementId: string | null },
  access: Access,
): Promise<CalendarEditor[]> {
  const rows = await db
    .select()
    .from(calendarEditors)
    .where(eq(calendarEditors.calendarId, calendar.id));
  const ids = (k: "positionId" | "groupId" | "roleId" | "memberId") =>
    rows.flatMap((r) => (r[k] ? [r[k]] : []));
  const term = await termIncludingToday(db);
  const reach = await loadReach(db, term?.id ?? null);
  const reached = (key: string) => reach.members.get(key) ?? new Set<string>();

  const positionRows = ids("positionId").length
    ? await db
        .select({ id: positions.id, name: positions.name })
        .from(positions)
        .where(
          and(
            inArray(positions.id, ids("positionId")),
            isNull(positions.deletedAt),
          ),
        )
    : [];
  const groupRows = ids("groupId").length
    ? await db
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(
          and(inArray(groups.id, ids("groupId")), isNull(groups.deletedAt)),
        )
    : [];
  const roleRows = ids("roleId").length
    ? await db
        .select({ id: roles.id, name: roles.name })
        .from(roles)
        .where(inArray(roles.id, ids("roleId")))
    : [];
  // Who each role reaches this term, through any grant of it.
  const roleGrants =
    roleRows.length && term
      ? await db
          .select()
          .from(grants)
          .where(
            and(
              inArray(
                grants.roleId,
                roleRows.map((r) => r.id),
              ),
              eq(grants.termId, term.id),
              eq(grants.needsApproval, false),
            ),
          )
      : [];
  const holders = (positionId: string) => [
    ...reached(`position:${positionId}`),
  ];
  const names = await loadMemberNames(db, [
    ...ids("memberId"),
    ...positionRows.flatMap((p) => holders(p.id)),
  ]);
  const maker = await madeBy(db, calendar);
  const called = await loadPositionNames(db);

  const editors: CalendarEditor[] = [
    ...positionRows.map((p) => {
      const who = holders(p.id).flatMap((id) => names.get(id)?.name ?? []);
      return {
        kind: "position" as const,
        id: p.id,
        name: called.get(p.id)!,
        line: `Position · ${who.length ? who.join(", ") : "Nobody this term"}`,
        madeIt: false,
        reachesYou: access.positionIds.includes(p.id),
      };
    }),
    ...groupRows.map((g) => ({
      kind: "group" as const,
      id: g.id,
      name: g.name,
      line: `Group · ${plural(reached(`group:${g.id}`).size, "member")}`,
      madeIt: false,
      reachesYou: access.groupIds.includes(g.id),
    })),
    ...roleRows.map((r) => {
      const people = new Set(
        roleGrants
          .filter((g) => g.roleId === r.id)
          .flatMap((g) =>
            g.memberId
              ? [g.memberId]
              : [
                  ...reached(
                    g.groupId
                      ? `group:${g.groupId}`
                      : g.positionId
                        ? `position:${g.positionId}`
                        : `account-type:${g.accountTypeId}`,
                  ),
                ],
          ),
      );
      return {
        kind: "role" as const,
        id: r.id,
        name: r.name,
        line: `Role · ${plural(people.size, "person", "people")}`,
        madeIt: false,
        reachesYou: access.roleIds.includes(r.id),
      };
    }),
    ...ids("memberId").flatMap((id) => {
      const member = names.get(id);
      if (!member) return [];
      return [
        {
          kind: "member" as const,
          id,
          name: member.name,
          line: "Member",
          initials: member.initials,
          madeIt: id === maker,
          reachesYou: id === access.memberId,
        },
      ];
    }),
  ];
  return editors.sort(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      a.name.localeCompare(b.name),
  );
}

/** Who made the calendar, or the requirement it belongs to, from the audit log. */
async function madeBy(
  db: Database,
  calendar: { id: string; requirementId: string | null },
): Promise<string | null> {
  const [made] = await db
    .select({ memberId: auditLog.actorMemberId })
    .from(auditLog)
    .where(
      or(
        and(
          eq(auditLog.action, "calendars.create"),
          eq(auditLog.recordId, calendar.id),
        ),
        calendar.requirementId
          ? and(
              eq(auditLog.action, "requirements.create"),
              eq(auditLog.recordId, calendar.requirementId),
            )
          : undefined,
      ),
    )
    .orderBy(asc(auditLog.at))
    .limit(1);
  return made?.memberId ?? null;
}
