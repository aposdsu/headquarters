import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  notExists,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { termIncludes } from "../terms.ts";
import { timeZoneSummary } from "../../lib/time-zones.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { groupIn, groupsLed } from "../group-members.ts";
import {
  accountTypes,
  groups,
  admins,
  grants,
  memberAccountTypes,
  members,
  positionHolders,
  positionOverrides,
  positions,
  positionTransitions,
  rolePermissions,
  terms,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import { loadPositionNames } from "../position-names.ts";
import { termToCopy } from "../term-source.ts";
import { can, type Access } from "./check.ts";
import { holdersOf } from "./last-admin.ts";
import type { Permission } from "./list.ts";

// Who can change permissions, and through what: an admin, a grant of their
// own, or a position or status that has it, or a group their position leads.
// Actions that could change this compare it before and after their work
// (`permissionGiversCheck` in actions/define.ts).

const GIVES: Permission = "change-permissions";

/**
 * The grants that have the permission, and the statuses, each with the term
 * it's for. A status has it from any it builds on.
 */
const carriers = (today: string, copied?: string) => sql`
  open_terms as (
    select ${terms.id} as id from ${terms} where ${terms.endsOn} >= ${today}
      ${copied ? sql`or ${terms.id} = ${copied}` : sql``}
  ),
  giving as (
    select ${grants.id} as id, ${grants.termId} as term_id,
      ${grants.memberId} as member_id, ${grants.positionId} as position_id,
      ${grants.groupId} as group_id, ${grants.accountTypeId} as account_type_id
    from ${grants}
    join ${rolePermissions} on ${rolePermissions.roleId} = ${grants.roleId}
      and ${rolePermissions.permission} = ${GIVES}
    where not ${grants.needsApproval}
  ),
  giving_types as (
    select account_type_id as id, term_id from giving
    where account_type_id is not null
    union
    select ${accountTypes.id}, giving_types.term_id from ${accountTypes}
    join giving_types on ${accountTypes.buildsOnId} = giving_types.id
  )`;

const today = async (db: Database) =>
  chapterToday((await getChapterSettings(db)).timeZone);

const isOpen = (termId: SQLWrapper) =>
  sql`${termId} in (select id from open_terms)`;

/**
 * Everything that lets someone change permissions, one line each: their id,
 * then through what, such as a position held in a term. Someone removed from
 * the chapter keeps theirs, on lines of their own, since restoring them brings
 * it back.
 *
 * In a term that hasn't ended, a position or status counts when it gives the
 * permission in any such term, because a finished hand-over gives next term's
 * holders what it has this term. What's held in an ended term counts by what
 * it gave then, and so does a position handed over from one. Removing or restoring someone doesn't turn on those.
 * An override that takes the permission away counts like one that adds it. The
 * term the next start copies counts as one that hasn't ended, except with
 * `openOnly`, which goes by the dates alone.
 */
/** A grant in `giving` counts for a position held in this term. */
const givenFor = (heldIn: SQLWrapper) =>
  sql`(giving.term_id = ${heldIn}
    or (${isOpen(sql`giving.term_id`)} and ${isOpen(heldIn)})
    or exists (
      select 1 from ${positionTransitions}
      where ${positionTransitions.positionId} = ${positions.id}
        and ${positionTransitions.fromTermId} = giving.term_id
        and ${positionTransitions.toTermId} = ${heldIn}
    ))`;

export async function permissionGivings(
  db: Database,
  { openOnly = false } = {},
): Promise<Set<string>> {
  // What a term has that hasn't started yet, it's about to get from this one.
  const copied = openOnly ? undefined : await termToCopy(db);
  const from = typeof copied === "object" ? copied.id : undefined;
  const heldIn = positionHolders.termId;
  const typeIn = memberAccountTypes.termId;
  const { rows } = (await db.execute(sql`
    with recursive ${carriers(await today(db), from)},
    held as (
      select ${admins.memberId} as member_id, 'admin' as by, true as open
      from ${admins}
      union all
      select member_id, 'grant ' || id || ' ' || term_id, true from giving
      where member_id is not null and ${isOpen(sql`term_id`)}
      union all
      select ${positionHolders.memberId},
        'position ' || ${positionHolders.positionId} || ' ' || ${heldIn},
        ${isOpen(heldIn)}
      from ${positionHolders}
      join ${positions} on ${positions.id} = ${positionHolders.positionId}
        and ${positions.deletedAt} is null
        and not ${positionHolders.recordOnly}
      where exists (
        select 1 from ${positionOverrides}
        where ${positionOverrides.positionId} = ${positions.id}
          and ${positionOverrides.permission} = ${GIVES}
      ) or exists (
        select 1 from giving
        where (giving.position_id = ${positions.id}
            or giving.group_id = case when ${isOpen(heldIn)}
              then ${positions.groupId} else ${groupIn(heldIn)} end)
          and ${givenFor(heldIn)}
      )
      union all
      select ${positionHolders.memberId},
        'lead ' || led.group_id || ' ' || ${heldIn} || ' ' || ${positions.id},
        ${isOpen(heldIn)}
      from ${positionHolders}
      join ${positions} on ${positions.id} = ${positionHolders.positionId}
        and ${positions.deletedAt} is null
        and not ${positionHolders.recordOnly}
      join ${terms} on ${terms.id} = ${heldIn}
      cross join lateral unnest(${groupsLed(
        // An open term has whoever leads now, the one the next start copies too.
        sql`case when ${isOpen(heldIn)} then 'infinity'::date else ${terms.endsOn} end`,
      )}) as led(group_id)
      where exists (
        select 1 from giving
        where giving.group_id::text = led.group_id and ${givenFor(heldIn)}
      )
      union all
      select ${memberAccountTypes.memberId},
        'status ' || ${memberAccountTypes.accountTypeId} || ' ' || ${typeIn},
        ${isOpen(typeIn)}
      from ${memberAccountTypes}
      where exists (
        select 1 from giving_types
        where giving_types.id = ${memberAccountTypes.accountTypeId}
          and (giving_types.term_id = ${typeIn}
            or (${isOpen(sql`giving_types.term_id`)} and ${isOpen(typeIn)}))
      )
    )
    select held.member_id || ' ' || held.by ||
      case when ${members.removedAt} is not null and held.open
        then ' removed' else '' end as line
    from held join ${members} on ${members.id} = held.member_id
    ${openOnly ? sql`where held.open` : sql``}`)) as {
    rows: { line: string }[];
  };
  return new Set(rows.map((r) => r.line));
}

/** What a term's dates, and what day it is, decide about who can change permissions. */
export type TermGivings = {
  /** Who can today, and everything that lets someone in a term that hasn't ended. */
  lines: Set<string>;
  /**
   * Today's term's last day, when anyone in that term can today, or anyone it
   * has handed a position over to.
   */
  until: string | null;
};

export async function termGivings(db: Database): Promise<TermGivings> {
  const day = await today(db);
  const holders = await holdersOf(db, GIVES);
  const open = await permissionGivings(db, { openOnly: true });
  const [term] = await db
    .select({ id: terms.id, endsOn: terms.endsOn })
    .from(terms)
    .where(termIncludes(day));
  const handedOver = term
    ? await db
        .select({
          positionId: positionTransitions.positionId,
          termId: positionTransitions.toTermId,
        })
        .from(positionTransitions)
        .where(
          and(
            eq(positionTransitions.fromTermId, term.id),
            isNotNull(positionTransitions.completedAt),
          ),
        )
    : [];
  const inIt = [...open]
    .map((line) => line.split(" "))
    .some(([id, by, heldId, termId, ledBy]) => {
      // A line through a led group names the position that leads it last.
      const positionId = by === "position" ? heldId : ledBy;
      return (
        holders.has(id!) &&
        (termId === term?.id ||
          ((by === "position" || by === "lead") &&
            handedOver.some(
              (h) => h.positionId === positionId && h.termId === termId,
            )))
      );
    });
  return {
    lines: new Set([...open, ...[...holders].map((id) => `${id} today`)]),
    until: term && inIt ? term.endsOn : null,
  };
}

/**
 * Whether a change to a term alters who can change permissions, now or in a
 * term that hasn't ended. An earlier last day for today's term does, since they
 * lose it sooner; a later one only lets them carry on.
 */
export const termGivingsDiffer = (before: TermGivings, after: TermGivings) =>
  before.lines.size !== after.lines.size ||
  [...before.lines].some((line) => !after.lines.has(line)) ||
  (before.until !== null && after.until !== null && after.until < before.until);

/** The statuses that let whoever has them now change permissions, id to name. */
export async function givingStatuses(
  db: Database,
): Promise<Map<string, string>> {
  const { rows } = (await db.execute(
    sql`with recursive ${carriers(await today(db))} select ${accountTypes.id} as id, ${accountTypes.name} as name from ${accountTypes} where ${accountTypes.id} in (select id from giving_types where ${isOpen(sql`term_id`)})`,
  )) as { rows: { id: string; name: string }[] };
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Which of these positions give their holders the permission in any of these
 * terms, or in one that hasn't ended. An override counts whichever way it goes.
 */
export async function givesPermissions(
  db: Database,
  positionIds: string[],
  termIds: string[],
): Promise<string[]> {
  if (!positionIds.length) return [];
  const { rows } = (await db.execute(sql`
    with recursive ${carriers(await today(db))}
    select ${positions.id} as id from ${positions}
    where ${inArray(positions.id, positionIds)} and (
      exists (
        select 1 from ${positionOverrides}
        where ${positionOverrides.positionId} = ${positions.id}
          and ${positionOverrides.permission} = ${GIVES}
      ) or exists (
        select 1 from giving
        where (giving.position_id = ${positions.id}
            or giving.group_id = ${positions.groupId}
            or giving.group_id::text = any(${groupsLed("now")}))
          and (${isOpen(sql`giving.term_id`)}
            or ${inArray(sql`giving.term_id`, termIds)})
      )
    )`)) as { rows: { id: string }[] };
  return rows.map((r) => r.id);
}

/** The people `after` has a line for that `before` doesn't. */
export const newlyGiving = (before: Set<string>, after: Set<string>) => [
  ...new Set(
    [...after]
      .filter((line) => !before.has(line))
      .map((line) => line.split(" ")[0]!),
  ),
];

/** What a change to `permissionGivings` came from. */
export type GivingCauses = {
  /** Who was removed or deleted, or restored (`back`). */
  people: string[];
  back: boolean;
  positions: string[];
  statuses: string[];
  /** Groups it came through whoever leads them. */
  groups?: string[];
  /** Whether a position's own grants or overrides are part of it too. */
  own?: boolean;
};

/**
 * What made two readings differ, or null when they don't. Removing, restoring
 * or deleting someone is about them, whatever let them change permissions.
 */
export async function givingCauses(
  db: Database,
  before: Set<string>,
  after: Set<string>,
): Promise<GivingCauses | null> {
  const gone = [...before].filter((line) => !after.has(line));
  const added = [...after].filter((line) => !before.has(line));
  const lines = [...gone, ...added].map((line) => {
    const [memberId, by, id, , leader] = line.split(" ") as [
      string,
      string,
      string?,
      string?,
      string?,
    ];
    return { memberId, by, id, leader, removed: line.endsWith(" removed") };
  });
  if (lines.length === 0) return null;
  const rows = await db
    .select({
      id: members.id,
      removedAt: members.removedAt,
      deletedAt: members.deletedAt,
    })
    .from(members)
    .where(inArray(members.id, [...new Set(lines.map((l) => l.memberId))]));
  const were = lines.slice(0, gone.length);
  const moved = rows.filter((r) =>
    were.some(
      (l) =>
        l.memberId === r.id &&
        (l.removed ? !r.removedAt || r.deletedAt : r.removedAt),
    ),
  );
  const from = (by: string) => [
    ...new Set(lines.filter((l) => l.by === by).map((l) => l.id!)),
  ];
  const leading = lines.flatMap((l) => (l.by === "lead" ? [l.leader!] : []));
  return {
    people: moved.map((r) => r.id),
    back: moved.every((r) => !r.removedAt),
    positions: [...new Set([...from("position"), ...leading])],
    statuses: from("status"),
    groups: from("lead"),
    own: lines.some((l) => l.by === "position"),
  };
}

/** "President", "President and Secretary", or "President, Secretary and 2 more". */
const listed = (names: string[]) =>
  names.length > 2
    ? `${names[0]}, ${names[1]} and ${names.length - 2} more`
    : names.join(" and ");

/** Who sees the names of positions, statuses and people it could be about. */
const KNOWS: Record<
  "people" | "positions" | "statuses" | "groups",
  Permission[]
> = {
  people: ["remove-members", "delete-an-account"],
  positions: ["manage-groups-and-positions"],
  groups: ["manage-groups-and-positions"],
  statuses: [
    "change-a-members-status",
    "change-chapter-settings",
    "invite-and-import-members",
    "manage-the-roster",
  ],
};

/**
 * Where a refusal is read: after most saves; in Assign positions, which saves
 * many at once; on importing new people; or on one row of the Membership
 * table, which names the person itself.
 */
export type RefusalPlace = "save" | "assign-positions" | "import" | "row";

const only = (what: string, why: string) =>
  `Only someone who can change permissions can ${what}, because ${why}.`;

const WHO_ELSE = "it changes who else can";
const ASK_AN_ADMIN = "Ask an admin to do it.";

/** Why someone can't save a term's dates, or choose a time zone where it's another day. */
export const TERM_REFUSAL = {
  dates: `${only("save these dates", "they change who else can")}\n${ASK_AN_ADMIN}`,
  timeZone: (zone: string) =>
    `${only(`choose ${timeZoneSummary(zone)} now`, "it's a different day there and that changes who else can")}\n${ASK_AN_ADMIN}`,
};

/** Why statuses such as "Active" can't be given or taken away. */
export const statusRefusal = (names: string[]) =>
  only(
    `give or take away ${listed(names)}`,
    `${names.length === 1 ? "it lets" : "they let"} members change them`,
  );

/**
 * Why someone who can't change permissions is refused, naming what it's about
 * when they may see that name.
 */
export async function giversOnly(
  db: Database,
  access: Access,
  causes: GivingCauses,
  place: RefusalPlace,
): Promise<string> {
  const say = (why: string, ask = ASK_AN_ADMIN) =>
    `${only("do this", why)}${place === "row" ? "" : `\n${ask}`}`;
  const knows = (what: keyof typeof KNOWS) =>
    (causes[what]?.length ?? 0) > 0 && KNOWS[what].some((p) => can(access, p));

  if (causes.people.length > 0) {
    if (!knows("people")) return say(WHO_ELSE);
    const names = await loadMemberNames(db, causes.people);
    const who = listed([...names.values()].map((m) => m.name).sort());
    return say(
      `${who} ${causes.back ? "could change them again" : "can change them"}`,
    );
  }
  // Changed through who leads a group and nothing else: the group is what
  // lets people change them.
  if (place === "save" && !causes.own && causes.groups && knows("groups")) {
    const rows = await db
      .select({ name: groups.name })
      .from(groups)
      .where(inArray(groups.id, causes.groups));
    const names = rows.map((r) => r.name).sort();
    if (names.length > 0) {
      return say(
        `${listed(names)} ${names.length === 1 ? "lets whoever is part of it" : "let whoever is part of them"} change them`,
      );
    }
  }
  if (knows("positions")) {
    const names = await lettingPositions(db, causes.positions);
    const one = names.length === 1;
    if (names.length > 0 && place === "row") {
      return only(
        `change who holds ${listed(names)}`,
        `${one ? "it lets its" : "they let their"} holders change them`,
      );
    }
    if (names.length > 0) {
      return say(
        `${listed(names)} ${one ? "lets its" : "let their"} holders change them`,
        place === "assign-positions"
          ? `Leave ${listed(names)} as ${one ? "it was" : "they were"} to save the rest, or ask an admin.`
          : undefined,
      );
    }
  }
  if (knows("statuses")) {
    const rows = await db
      .select({ name: accountTypes.name })
      .from(accountTypes)
      .where(inArray(accountTypes.id, causes.statuses));
    const names = rows.map((r) => r.name).sort();
    if (names.length > 0 && place === "row") return statusRefusal(names);
    if (names.length > 0) {
      return say(
        `${listed(names)} ${names.length === 1 ? "lets" : "let"} members change them`,
        place === "import"
          ? "Give those people another status, or ask an admin to import them."
          : undefined,
      );
    }
  }
  return say(WHO_ELSE);
}

/** Their names, leaving out any that take the permission away: they don't let anyone. */
async function lettingPositions(db: Database, ids: string[]) {
  const rows = await db
    .select({ id: positions.id })
    .from(positions)
    .where(
      and(
        inArray(positions.id, ids),
        notExists(
          db
            .select({ id: positionOverrides.id })
            .from(positionOverrides)
            .where(
              and(
                eq(positionOverrides.positionId, positions.id),
                eq(positionOverrides.permission, GIVES),
                eq(positionOverrides.effect, "take-away"),
              ),
            ),
        ),
      ),
    );
  const called = await loadPositionNames(db);
  return rows.map((r) => called.get(r.id)!).sort();
}
