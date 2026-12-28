import { and, asc, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { bySystemAdmin } from "../../lib/system-admin-name.ts";
import { withoutActor } from "../audit-kinds.ts";
import { actorKindOf } from "../audit-log.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  admins,
  auditLog,
  featureSwitches,
  groups,
  memberAccountTypes,
  positionHolders,
  positions,
  systemGrants,
  terms,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import { loadRoster } from "../members/roster.ts";
import { holdsOn } from "../permissions/check.ts";
import { CHANGE_FEATURE_SWITCHES } from "../system-access.ts";
import { defaultState, listReach } from "./check.ts";
import { FEATURES, type Feature } from "./list.ts";
import { loadAudience, type Kind } from "./store.ts";
import { allIn, mapIn } from "../in-turn.ts";

// What the Feature switches pages show.

const DAY_MS = 86_400_000;
/** On for everyone this long, a switch can come out of the code. */
const READY_AFTER_DAYS = 14;

/**
 * Who made a change: a member, or one of the two that aren't members. A
 * system admin is "Morgan Ellis, system admin" (`named`), or "System admin"
 * on a change recorded before system admins were told apart.
 */
export type Changer =
  | { kind: "member"; name: string; initials: string }
  | { kind: "system-admin"; name: string; named: boolean }
  | { kind: "developer"; name: string };

const DEVELOPER: Changer = { kind: "developer", name: "A developer" };
const systemAdmin = (recorded: string | null): Changer => ({
  kind: "system-admin",
  name: bySystemAdmin(recorded),
  named: recorded !== null,
});

/** The audit log's switch changes, newest first. One switch's, or all. */
async function changeLog(db: Database, name?: Feature) {
  // ponytail: every change at once; a switch lives weeks, not years.
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.recordType, "feature-switch"),
        name ? eq(auditLog.recordId, name) : undefined,
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id));
  const names = await loadMemberNames(
    db,
    rows.flatMap((r) => r.actorMemberId ?? []),
  );
  return rows.map((r) => {
    const member = r.actorMemberId ? names.get(r.actorMemberId) : undefined;
    const who: Changer = member
      ? { kind: "member", name: member.name, initials: member.initials }
      : actorKindOf(r) === "developer"
        ? DEVELOPER
        : systemAdmin(r.actorName);
    // "Turned Blog off" reads "turned it off" on the switch's own page.
    const what = withoutActor(r.summary)
      .replace(`Turned ${r.recordName} `, "turned it ")
      .replace(`turned ${r.recordName} `, "turned it ");
    return { id: r.id, name: r.recordId, at: r.at, who, what };
  });
}

/** Every switch in the code's order, as the list and its own page show it. */
export async function loadSwitches(db: Database) {
  const [rows, audience, log, { timeZone }] = await allIn(db, [
    async () => db.select().from(featureSwitches),
    async () => loadAudience(db),
    async () => changeLog(db),
    async () => getChapterSettings(db),
  ]);
  const names = await loadMemberNames(
    db,
    rows.flatMap((r) => r.changedByMemberId ?? []),
  );
  return mapIn(
    db,
    FEATURES,
    async ({ name, label, covers, area, notReady }) => {
      const row = rows.find((r) => r.name === name);
      const state = row?.state ?? defaultState();
      let changed: { on: string; by: string } | null = null;
      if (row?.changedAt) {
        const member = row.changedByMemberId
          ? names.get(row.changedByMemberId)
          : undefined;
        // With no member on the row, the log says which of the two it was.
        const logged = log.find((c) => c.name === name)?.who;
        changed = {
          on: formatChapterTime(row.changedAt, timeZone, "MMM d"),
          by:
            member?.name ??
            (logged?.kind === "system-admin" ? logged.name : "a developer"),
        };
      }
      const ready =
        state === "everyone" &&
        row?.changedAt &&
        now().getTime() - row.changedAt.getTime() >= READY_AFTER_DAYS * DAY_MS;
      return {
        name,
        label,
        covers,
        area,
        notReady: notReady ?? null,
        state,
        audience: audience.filter((a) => a.switchName === name),
        reach:
          state === "some" ? (await listReach(db, name)).length : undefined,
        changed,
        everyoneSince: ready ? changed!.on : null,
      };
    },
  );
}

export type SwitchView = Awaited<ReturnType<typeof loadSwitches>>[number];

/** One switch's changes, or every switch's, newest first. */
export async function loadChanges(db: Database, name?: Feature) {
  const [log, { timeZone }] = await allIn(db, [
    async () => changeLog(db, name),
    async () => getChapterSettings(db),
  ]);
  return log.map(({ id, name, who, what, at }) => ({
    id,
    name,
    who,
    what,
    when: formatChapterTime(at, timeZone, "MMM d, h:mm a"),
  }));
}

export type Change = Awaited<ReturnType<typeof loadChanges>>[number];

export type Choice = {
  kind: Kind;
  id: string;
  name: string;
  initials: string;
  detail: string;
  /** The members this choice reaches today, to count them as they're picked. */
  reach: string[];
};

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/**
 * Everyone and everything a switch can be turned on for, and each member's
 * name, A to Z. An account type counts as the switch check counts it: the
 * members with exactly that type.
 */
export async function loadChoices(db: Database) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const termToday = and(lte(terms.startsOn, today), gte(terms.endsOn, today));
  const [allGroups, allPositions, types, held, typed, roster] = await allIn(
    db,
    [
      async () =>
        db
          .select({ id: groups.id, name: groups.name })
          .from(groups)
          .where(isNull(groups.deletedAt))
          .orderBy(asc(groups.name)),
      async () =>
        db
          .select({
            id: positions.id,
            name: positions.name,
            group: groups.name,
          })
          .from(positions)
          .innerJoin(groups, eq(groups.id, positions.groupId))
          .where(isNull(positions.deletedAt))
          .orderBy(asc(positions.name), asc(groups.name)),
      async () =>
        db
          .select({ id: accountTypes.id, name: accountTypes.name })
          .from(accountTypes)
          .where(isNull(accountTypes.deletedAt))
          .orderBy(asc(accountTypes.name)),
      async () =>
        db
          .select({
            memberId: positionHolders.memberId,
            positionId: positions.id,
            groupId: positions.groupId,
          })
          .from(positionHolders)
          .innerJoin(positions, eq(positions.id, positionHolders.positionId))
          .innerJoin(terms, eq(terms.id, positionHolders.termId))
          .where(and(holdsOn(db, today), isNull(positions.deletedAt))),
      async () =>
        db
          .select({
            memberId: memberAccountTypes.memberId,
            accountTypeId: memberAccountTypes.accountTypeId,
          })
          .from(memberAccountTypes)
          .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
          .where(termToday),
      // Nobody's private profile fields: this page shows names and statuses.
      async () =>
        loadRoster(db, {
          memberId: "",
          isAdmin: false,
          onExecutiveBoard: false,
          managesRoster: false,
          isOfficer: false,
          accountTypeIds: [],
          groupIds: [],
          positionIds: [],
        }),
    ],
  );
  const names = new Map(roster.members.map((m) => [m.id, m.name]));
  const square = (
    kind: Kind,
    { id, name }: { id: string; name: string },
    reach: string[],
    detail = people(reach.length),
  ): Choice => ({ kind, id, name, initials: "", detail, reach });
  const choices: Choice[] = [
    ...types.map((t) =>
      square(
        "account-type",
        t,
        typed.filter((m) => m.accountTypeId === t.id).map((m) => m.memberId),
      ),
    ),
    ...allGroups.map((g) =>
      square("group", g, [
        ...new Set(
          held.filter((h) => h.groupId === g.id).map((h) => h.memberId),
        ),
      ]),
    ),
    ...allPositions.map((p) => {
      const reach = held
        .filter((h) => h.positionId === p.id)
        .map((h) => h.memberId);
      const holders = reach.map((id) => names.get(id)).join(", ");
      // The group too, since two groups can each have a President.
      return square(
        "position",
        p,
        reach,
        `${p.group} · ${holders || "Nobody"}`,
      );
    }),
    ...roster.members.map((m) => ({
      kind: "member" as const,
      id: m.id,
      name: m.name,
      initials: m.initials,
      detail: [m.pnmClass, m.status?.name].filter(Boolean).join(" · "),
      reach: [m.id],
    })),
  ];
  return { choices, names: [...names] };
}

/** The admins who may change switches, the longest-standing first. */
export async function loadSwitchAdmins(db: Database) {
  const rows = await db
    .select({ memberId: admins.memberId })
    .from(admins)
    .innerJoin(systemGrants, eq(systemGrants.memberId, admins.memberId))
    .where(eq(systemGrants.permission, CHANGE_FEATURE_SWITCHES))
    .orderBy(asc(admins.addedAt));
  const names = await loadMemberNames(
    db,
    rows.map((r) => r.memberId),
  );
  return rows.map(({ memberId }) => {
    const { name, initials } = names.get(memberId)!;
    return { memberId, name, initials };
  });
}
